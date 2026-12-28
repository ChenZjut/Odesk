#include "adapters/screen/apple.hpp"
#include "adapters/screen/mac_keys.hpp"
#include <AppKit/AppKit.h>
#include <AVFoundation/AVFoundation.h>
#include <CoreAudio/CoreAudio.h>
#include <CoreGraphics/CoreGraphics.h>
#include <QuartzCore/CATransaction.h>
#include <new>
#include <stdio.h>
#include <string.h>

using namespace odesk::screen;

// AppKit can route Command key-up away from the view after handling an
// equivalent. Keep release paired with the original first responder.
@interface OdeskWindow : NSWindow
@end
@implementation OdeskWindow
- (void)sendEvent:(NSEvent*)e {
    if (e.type == NSEventTypeKeyUp && (e.modifierFlags & NSEventModifierFlagCommand))
        [self.firstResponder keyUp:e];
    else [super sendEvent:e];
}
@end

@interface OdeskCanvas : NSView <NSWindowDelegate,NSTextInputClient> {
@public
    Events* events;
    odesk::audio::Choices* sound;
    NSSegmentedControl* soundBar;
    PictureMenu* pictureMenu;
    NSSegmentedControl* controls;
    NSInteger captureIndex;
    bool locked, armMouse, suppressReturn;
    double residualX, residualY;
    Viewport viewport;
    bool closed, dirty, remoteCursor;
    NSTimeInterval since;
@private
    Shortcuts shortcuts;
    NSString* marked;
    NSRange selection;
    double dx, dy;
}
- (void)blur;
- (void)unlock;
- (BOOL)canCapture;
@end

@implementation OdeskCanvas
- (void)selectSound:(NSSegmentedControl*)bar {
    if (!sound) return;
    if (!bar.selectedSegment) {
        sound->playing=!sound->playing;
        return;
    }
    if (sound->share) { sound->share=false; sound->input=0; return; }
    if (!events->allowed() || !sound->available) return;
    AudioObjectPropertyAddress property{kAudioHardwarePropertyDefaultInputDevice,
        kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    UInt32 size=sizeof(sound->input);
    sound->input=0;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject,&property,0,nullptr,&size,&sound->input)!=noErr ||
        !sound->input) { sound->fault=odesk::audio::Fault::changed; return; }
    auto status=[AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    if (status==AVAuthorizationStatusNotDetermined)
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL) {}];
    else if (status!=AVAuthorizationStatusAuthorized) {
        sound->fault=odesk::audio::Fault::permission; return;
    }
    sound->fault=odesk::audio::Fault::none;
    sound->share=true;
}
- (BOOL)canCapture {
    return captureIndex && events && events->active() && pictureMenu && !pictureMenu->change &&
           pictureMenu->confirmed.serial && pictureMenu->confirmed.scene==Scene::game &&
           (pictureMenu->state==Pending::ready || pictureMenu->state==Pending::refused);
}
- (void)unlock {
    armMouse=false;
    residualX=residualY=0;
    if (locked) {
        CGAssociateMouseAndMouseCursorPosition(true);
        [NSCursor unhide];
        locked=false;
    }
}
- (void)captureKeys:(BOOL)keys mouse:(BOOL)mouse {
    if (!mouse) [self unlock];
    events->capture(keys,mouse);
    shortcuts.reset();
    [self.inputContext discardMarkedText];
    [self unmarkText];
    since=NSProcessInfo.processInfo.systemUptime;
}
- (void)selectScene:(NSSegmentedControl*)sender {
    NSInteger i=sender.selectedSegment;
    if (captureIndex && i>=captureIndex) {
        if (![self canCapture]) return;
        if (i==captureIndex) [self captureKeys:!events->physical mouse:locked];
        else if (locked) [self captureKeys:events->physical mouse:NO];
        else armMouse=!armMouse;
        [self.window makeFirstResponder:self];
        return;
    }
    if (i>=0 && i<3) {
        if (events->physical || locked || armMouse) [self captureKeys:NO mouse:NO];
        pictureMenu->choose(Scene(i));
    }
    else if (i==3) pictureMenu->retry=true;
    else if (i==4) {
        pictureMenu->remember=!pictureMenu->remember;
        [sender setLabel:(pictureMenu->remember ? @"✓ 记住" : @"记住下次选择") forSegment:4];
    } else if (i==5) {
        pictureMenu->clear=true;
        [sender setLabel:@"记住下次选择" forSegment:4];
    }
}
- (BOOL)isFlipped { return YES; }
- (void)resetCursorRects {
    [super resetCursorRects];
    if (!remoteCursor || !viewport.width || !viewport.height) return;
    const auto r=viewport;
    auto rect=[self convertRectFromBacking:NSMakeRect(r.left,r.top,r.width,r.height)];
    auto blank=[[NSImage alloc] initWithSize:NSMakeSize(1,1)];
    [self addCursorRect:rect cursor:[[NSCursor alloc] initWithImage:blank hotSpot:NSZeroPoint]];
}
- (BOOL)acceptsFirstResponder { return YES; }
- (void)blur {
    [self unlock];
    if (events) events->focus(false);
    shortcuts.reset();
    dx = dy = 0;
    since = NSProcessInfo.processInfo.systemUptime;
    [self.inputContext discardMarkedText];
    [self unmarkText];
}
- (void)windowDidResignKey:(NSNotification*)n { [self blur]; }
- (void)windowWillMiniaturize:(NSNotification*)n { [self blur]; }
- (void)windowDidDeminiaturize:(NSNotification*)n { dirty = true; }
- (void)windowWillClose:(NSNotification*)n { closed = true; [self blur]; }
- (void)windowDidResize:(NSNotification*)n { dirty = true; [self blur]; }
- (void)windowDidChangeBackingProperties:(NSNotification*)n { dirty = true; [self blur]; }
- (BOOL)accept:(NSEvent*)e {
    return events && events->active() && !closed && !dirty && self.window.isKeyWindow &&
           NSApp.isActive && e.timestamp >= since;
}
- (void)pointer:(NSEvent*)event key:(unsigned)button down:(BOOL)down {
    if (![self accept:event]) return;
    auto p = [self convertPointToBacking:[self convertPoint:event.locationInWindow fromView:nil]];
    odesk::screen::Point point{};
    if (!viewport.map(p.x,p.y,point)) {
        if (!down && button) [self blur]; // drag ended outside content
        return;
    }
    if (armMouse && button==left_button && down && [self canCapture]) {
        armMouse=false;
        if (CGAssociateMouseAndMouseCursorPosition(false)==kCGErrorSuccess) {
            locked=true;
            [NSCursor hide];
            [self captureKeys:events->physical mouse:YES];
        } else NSBeep();
        return; // the arming click is local
    }
    if (locked) {
        point={};
        if (button==move) {
            residualX+=event.deltaX;
            residualY+=event.deltaY;
            auto whole=[](double v) { return int(v>32767 ? 32767 : v< -32767 ? -32767 : v); };
            int x=whole(residualX), y=whole(residualY);
            residualX-=x;
            residualY-=y;
            if (x || y) events->push(Event::delta(x,y));
            return;
        }
    }
    if (button == wheel) {
        double scale = event.hasPreciseScrollingDeltas ? 3.0 : 120.0;
        dy += event.scrollingDeltaY*scale;
        dx -= event.scrollingDeltaX*scale;
        auto scroll = [&](double& delta, unsigned k) {
            int ticks = int(delta > 1200 ? 1200 : delta < -1200 ? -1200 : delta);
            if (!ticks) return;
            events->push({k,ticks > 0,point,unsigned(ticks < 0 ? -ticks : ticks),locked});
            delta = delta-double(int(delta));
        };
        scroll(dy,wheel);
        scroll(dx,horizontal);
    } else events->push({button,bool(down),point,0,locked});
}
- (void)mouseMoved:(NSEvent*)e { [self pointer:e key:move down:NO]; }
- (void)mouseDragged:(NSEvent*)e { [self mouseMoved:e]; }
- (void)rightMouseDragged:(NSEvent*)e { [self mouseMoved:e]; }
- (void)otherMouseDragged:(NSEvent*)e { [self mouseMoved:e]; }
- (void)mouseDown:(NSEvent*)e { [self pointer:e key:left_button down:YES]; }
- (void)mouseUp:(NSEvent*)e { [self pointer:e key:left_button down:NO]; }
- (void)rightMouseDown:(NSEvent*)e { [self pointer:e key:right_button down:YES]; }
- (void)rightMouseUp:(NSEvent*)e { [self pointer:e key:right_button down:NO]; }
- (void)otherMouseDown:(NSEvent*)e { if (e.buttonNumber == 2) [self pointer:e key:middle_button down:YES]; }
- (void)otherMouseUp:(NSEvent*)e { if (e.buttonNumber == 2) [self pointer:e key:middle_button down:NO]; }
- (void)scrollWheel:(NSEvent*)e { [self pointer:e key:wheel down:NO]; }
- (void)flagsChanged:(NSEvent*)e {
    if (![self accept:e]) return;
    const auto f = e.modifierFlags;
    switch (e.keyCode) {
        case 54: case 55: shortcuts.update(*events,55,f & NSEventModifierFlagCommand); break;
        case 59: case 62: shortcuts.update(*events,59,f & NSEventModifierFlagControl); break;
        case 56: case 60: shortcuts.update(*events,56,f & NSEventModifierFlagShift); break;
        case 58: case 61: shortcuts.update(*events,58,f & NSEventModifierFlagOption); break;
    }
}
- (BOOL)performKeyEquivalent:(NSEvent*)e {
    if (!(e.modifierFlags & NSEventModifierFlagCommand)) return NO;
    if (e.keyCode == 13 || e.keyCode == 12) { [self.window performClose:nil]; return YES; }
    if (![self accept:e]) return NO;
    [self keyDown:e];
    return YES;
}
- (void)keyDown:(NSEvent*)e {
    if (![self accept:e]) return;
    const auto mods = NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption;
    if (events->physical || (e.modifierFlags & mods) || (![self hasMarkedText] && special(shortcut(e.keyCode))))
        shortcuts.update(*events,e.keyCode,true);
    else [self interpretKeyEvents:@[e]];
}
- (void)keyUp:(NSEvent*)e {
    if ([self accept:e]) shortcuts.update(*events,e.keyCode,false);
}
- (BOOL)hasMarkedText { return marked.length != 0; }
- (NSRange)markedRange { return [self hasMarkedText] ? NSMakeRange(0,marked.length) : NSMakeRange(NSNotFound,0); }
- (NSRange)selectedRange { return selection; }
- (void)unmarkText { marked = nil; selection = NSMakeRange(0,0); }
- (void)setMarkedText:(id)text selectedRange:(NSRange)r replacementRange:(NSRange)unused {
    if (!events || !events->active()) return;
    marked = [text isKindOfClass:NSAttributedString.class] ? [text string] : [text copy];
    selection = r;
}
- (NSArray<NSAttributedStringKey>*)validAttributesForMarkedText { return @[]; }
- (NSAttributedString*)attributedSubstringForProposedRange:(NSRange)r actualRange:(NSRangePointer)actual {
    if (actual) *actual = NSMakeRange(NSNotFound,0);
    return nil;
}
- (NSUInteger)characterIndexForPoint:(NSPoint)p { return NSNotFound; }
- (NSRect)firstRectForCharacterRange:(NSRange)r actualRange:(NSRangePointer)actual {
    if (actual) *actual = r;
    auto point = self.window.mouseLocationOutsideOfEventStream;
    return [self.window convertRectToScreen:NSMakeRect(point.x,point.y,1,18)];
}
- (void)doCommandBySelector:(SEL)command {}
- (void)insertText:(id)value { [self insertText:value replacementRange:NSMakeRange(NSNotFound,0)]; }
- (void)insertText:(id)value replacementRange:(NSRange)unused {
    [self unmarkText];
    if (!events || !events->active() || events->physical || !self.window.isKeyWindow || !NSApp.isActive) return;
    NSString* str = [value isKindOfClass:NSAttributedString.class] ? [value string] : value;
    for (NSUInteger i = 0; i < str.length; ++i) {
        unsigned c = [str characterAtIndex:i];
        if (c >= 0xd800 && c <= 0xdbff) {
            if (++i == str.length) return;
            unsigned low = [str characterAtIndex:i];
            if (low < 0xdc00 || low > 0xdfff) return;
            c = 0x10000+((c-0xd800)<<10)+(low-0xdc00);
        }
        if (!events->push({unicode_text,true,{},c})) return;
    }
}
@end

namespace odesk::screen {
struct Platform::Impl {
    Decoder decoder;
    Codec fallback;
    bool software=false;
    Renderer renderer;
    NSWindow* window = nil;
    OdeskCanvas* canvas = nil;
    NSTextField* mask = nil;
    CAMetalLayer* layer = nil;
    CALayer* marker = nil;
    Pointer last{};
    bool positioned=false;
    CVPixelBufferRef picture = nullptr; // borrowed from decoder, never leaves main thread
    CVPixelBufferRef pending = nullptr;
    bool enabled = false;

    bool paint(Events& ev) {
        if (!picture || !ev.width || !ev.height || !window.visible || window.miniaturized) return false;
        NSRect area = [canvas convertRectToBacking:canvas.bounds];
        const auto w = unsigned(area.size.width), h = unsigned(area.size.height);
        if (w < 2 || h < 2) return false;
        auto rect = Viewport::fit(w,h,ev.width,ev.height);
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        layer.contentsScale = window.backingScaleFactor;
        layer.drawableSize = CGSizeMake(w,h);
        [CATransaction commit];
        [CATransaction flush];
        id<CAMetalDrawable> drawable = [layer nextDrawable];
        if (!drawable || !renderer.draw(picture,ev.width,ev.height,rect,drawable.texture,drawable)) return false;
        const auto old=canvas->viewport;
        if (canvas->dirty || rect.left!=old.left || rect.top!=old.top ||
            rect.width!=old.width || rect.height!=old.height) positioned=false;
        canvas->viewport = rect;
        canvas->dirty = false;
        return true;
    }
};

Platform::~Platform() { close_view(); }
bool Platform::init(const char* mode, bool host) {
    @autoreleasepool {
        if (host || strcmp(mode,"watch") || !NSThread.isMainThread) return false;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        [NSApp finishLaunching];
        p = new(std::nothrow) Impl;
        if (!p) return false;
        auto gpu = MTLCreateSystemDefaultDevice();
        if (!p->renderer.open(gpu)) return false;
        const auto style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                           NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
        NSWindow* window = [[OdeskWindow alloc] initWithContentRect:NSMakeRect(0,0,960,540)
                styleMask:style backing:NSBackingStoreBuffered defer:NO];
        p->window = window;
        window.releasedWhenClosed = NO;
        window.contentMinSize = NSMakeSize(320,180);
        window.title = @"Odesk · 正在等待对方确认";
        window.acceptsMouseMovedEvents = YES;
        OdeskCanvas* canvas = [[OdeskCanvas alloc] initWithFrame:window.contentView.bounds];
        if (!window || !canvas) return false;
        p->canvas = canvas;
        canvas->events = &events;
        if (sound.allow && !wall) {
            canvas->sound=&sound;
            auto bar=[NSSegmentedControl segmentedControlWithLabels:@[@"静音播放",@"共享麦克风"]
                trackingMode:NSSegmentSwitchTrackingMomentary target:canvas action:@selector(selectSound:)];
            canvas->soundBar=bar;
            [bar setWidth:95 forSegment:0];
            [bar setWidth:225 forSegment:1];
            [bar setEnabled:NO forSegment:1];
            [bar sizeToFit];
            auto item=[[NSTitlebarAccessoryViewController alloc] init];
            item.view=bar;
            item.layoutAttribute=NSLayoutAttributeBottom;
            [window addTitlebarAccessoryViewController:item];
        }
        if (menu.supported && !wall) {
            canvas->pictureMenu=&menu;
            NSMutableArray* labels=[@[@"普通办公",@"性能办公",@"游戏性能",@"核实"] mutableCopy];
            if (menu.persistent) [labels addObjectsFromArray:@[@"记住下次选择",@"清除偏好"]];
            if (game_channel) {
                canvas->captureIndex=labels.count;
                [labels addObjectsFromArray:@[@"物理键盘",@"相对鼠标"]];
            }
            auto bar=[NSSegmentedControl segmentedControlWithLabels:labels
                trackingMode:NSSegmentSwitchTrackingMomentary target:canvas action:@selector(selectScene:)];
            canvas->controls=bar;
            [bar sizeToFit];
            auto accessory=[[NSTitlebarAccessoryViewController alloc] init];
            accessory.view=bar;
            accessory.layoutAttribute=NSLayoutAttributeBottom;
            [window addTitlebarAccessoryViewController:accessory];
            window.contentMinSize=NSMakeSize(bar.frame.size.width+8,180);
        }
        canvas.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        p->layer = [CAMetalLayer layer];
        p->layer.device = gpu;
        p->layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
        canvas.layer = p->layer;
        canvas.wantsLayer = YES;
        p->marker=[CALayer layer];
        p->marker.bounds=CGRectMake(0,0,11,11);
        p->marker.cornerRadius=5.5;
        p->marker.backgroundColor=NSColor.blackColor.CGColor;
        p->marker.borderColor=NSColor.whiteColor.CGColor;
        p->marker.borderWidth=2;
        p->marker.hidden=YES;
        [p->layer addSublayer:p->marker];
        [window.contentView addSubview:canvas];
        p->mask = [NSTextField labelWithString:@""];
        p->mask.alignment = NSTextAlignmentCenter;
        p->mask.font = [NSFont systemFontOfSize:17 weight:NSFontWeightMedium];
        p->mask.textColor = [NSColor colorWithSRGBRed:0.06 green:0.29 blue:0.21 alpha:1];
        p->mask.frame = NSMakeRect(0,258,960,24);
        p->mask.autoresizingMask = NSViewWidthSizable | NSViewMinYMargin | NSViewMaxYMargin;
        window.backgroundColor = [NSColor colorWithSRGBRed:0.94 green:0.98 blue:0.96 alpha:1];
        [window.contentView addSubview:p->mask];
        window.delegate = canvas;
        [window center];
        [window makeFirstResponder:canvas];
        [window makeKeyAndOrderFront:nil];
        if (@available(macOS 14.0,*)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
        return true;
    }
}
bool Platform::show(Notice n) {
    @autoreleasepool {
        if (p->canvas->closed) return false;
        if (n == Notice::live || n == Notice::view_only) {
            p->window.title = events.allowed() ? @"Odesk · 可操作 · ⌘ 作为 Ctrl" :
                n == Notice::view_only ? @"Odesk · 操作暂不可用，当前仅观看" : @"Odesk · 仅观看";
            return true;
        }
        [p->canvas blur];
        p->canvas.hidden = YES;
        p->picture = nullptr;
        p->mask.hidden = NO;
        NSString* text;
        switch (n) {
            case Notice::approval: text = @"正在等待对方确认"; break;
            case Notice::first: text = @"已获准，正在等待画面"; break;
            case Notice::refreshing: text = @"正在重新获取画面"; break;
            case Notice::silent: text = @"正在等待远端设备响应"; break;
            case Notice::rejected: text = @"本次连接未获批准"; break;
            case Notice::stopped: text = @"对方已结束共享"; break;
            case Notice::first_timeout: text = @"等待画面超时，请重新连接"; break;
            case Notice::offline: text = @"对方未响应，请重新连接"; break;
            case Notice::media_error: text = @"画面恢复失败，请重新连接"; break;
            case Notice::incompatible: text = @"双方没有可用的画面格式，请选择自动后重试"; break;
            case Notice::expired: text = @"本次连接已超时"; break;
            default: text = @"连接已断开，请检查网络后重新连接"; break;
        }
        p->mask.stringValue = text;
        p->window.title = n < Notice::live ? @"Odesk · 关闭窗口可取消" : @"Odesk · 已断开";
        [p->window displayIfNeeded];
        return true;
    }
}
bool Platform::prepare_view(const Unit& unit, bool restart, const Picture* external) {
    @autoreleasepool {
        if (restart) {
            [p->canvas blur];
            p->enabled = false;
            p->window.title = @"Odesk · 仅观看";
        }
        // Do not expose a decoded but unscheduled image to an ordinary repaint.
        p->picture=nullptr;
        if (external) {
            p->fallback.reset();
            p->pending=p->decoder.upload(*external);
        } else {
            p->pending=p->software && !unit.hevc ? nullptr : p->decoder.decode(unit,restart);
            if (!p->pending) {
                if (unit.hevc) return false; // request a fresh key frame on a negotiated alternative
                if (!p->software) fprintf(stderr,"09A VideoToolbox failed, trying OpenH264\n");
                p->software=true;
                // Never feed a predicted frame to an uninitialized decoder.
                // Returning false requests a new, independently decodable IDR.
                if (p->fallback.empty() && !unit.key) return false;
                Picture decoded{};
                if (!p->fallback.decode(unit,restart || p->fallback.empty(),decoded)) return false;
                p->pending=p->decoder.upload(decoded);
            }
        }
        software_decode=!external && (p->software || !p->decoder.accelerated);
        return p->pending!=nullptr;
    }
}
bool Platform::present_view() {
    @autoreleasepool {
        p->picture=p->pending;
        p->pending=nullptr;
        if (!p->picture) return false;
        if (p->canvas.hidden) {
            p->canvas.hidden = NO;
            p->mask.hidden = YES;
            [p->window makeFirstResponder:p->canvas];
        }
        return p->paint(events);
    }
}
bool Platform::watching() {
    @autoreleasepool {
        auto canvas = p->canvas;
        auto window = p->window;
        if (!events.width && p->picture) {
            p->picture = nullptr;
            [canvas blur];
            window.title = @"Odesk · 正在调整画面";
        }
        if (p->enabled != events.allowed()) {
            [canvas blur];
            p->enabled = events.allowed();
            if (events.width) window.title = p->enabled ? @"Odesk · 可操作 · ⌘ 作为 Ctrl" : @"Odesk · 仅观看";
        }
        if (canvas->locked && !events.relative) [canvas blur];
        if ((events.physical || canvas->locked || canvas->armMouse) && ![canvas canCapture]) [canvas blur];
        for (int i = 0; i < 64 && !canvas->closed; ++i) {
            NSEvent* e = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:NSDate.distantPast
                                             inMode:NSDefaultRunLoopMode dequeue:YES];
            if (!e) break;
            if (e.type==NSEventTypeKeyDown || e.type==NSEventTypeKeyUp) {
                if (canvas->suppressReturn && (e.keyCode==36 || e.keyCode==76)) {
                    const bool up=e.type==NSEventTypeKeyUp;
                    if (up || !e.isARepeat) canvas->suppressReturn=false;
                    if (up || e.isARepeat) continue;
                }
                if (e.type==NSEventTypeKeyDown && capture_exit(e.keyCode,
                    e.modifierFlags&NSEventModifierFlagControl,e.modifierFlags&NSEventModifierFlagOption,
                    events.physical || canvas->locked || canvas->armMouse)) {
                    canvas->suppressReturn=true;
                    [canvas blur];
                    continue;
                }
            }
            [NSApp sendEvent:e];
        }
        if (canvas->closed) return false;
        if (auto bar=canvas->soundBar) {
            using odesk::audio::Fault;
            NSString* mic=sound.live ? @"正在共享麦克风 · 停止" : sound.share ? @"等待麦克风 · 取消" :
                sound.fault==Fault::permission ? @"请在系统设置允许麦克风" :
                sound.fault==Fault::changed ? @"设备已改变 · 重新共享" :
                sound.fault==Fault::echo ? @"回声消除不可用 · 重试" :
                sound.available ? @"共享麦克风" : @"远端未开放麦克风";
            NSString* play=sound.playing ? @"静音播放" : @"恢复播放";
            if (![[bar labelForSegment:0] isEqualToString:play]) [bar setLabel:play forSegment:0];
            if (![[bar labelForSegment:1] isEqualToString:mic]) [bar setLabel:mic forSegment:1];
            [bar setEnabled:sound.share || (events.allowed() && sound.available) forSegment:1];
        }
        if (canvas->pictureMenu && events.width) {
            char info[256]{};
            menu.describe(info,measured,presented_fps);
            NSString* title=[NSString stringWithFormat:@"Odesk · %@ %s",
                p->enabled ? @"可操作 · ⌘ 作为 Ctrl" : @"仅观看",info];
            if (canvas->captureIndex) {
                const auto k=canvas->captureIndex;
                auto bar=canvas->controls;
                BOOL enable=[canvas canCapture];
                if ([bar isEnabledForSegment:k]!=enable) {
                    [bar setEnabled:enable forSegment:k];
                    [bar setEnabled:enable forSegment:k+1];
                }
                if (canvas->armMouse) title=@"Odesk · 点击画面捕获鼠标 · ⌃⌥Return 取消";
                else if (events.physical || canvas->locked)
                    title=[NSString stringWithFormat:@"Odesk · ⌃⌥Return 释放 %@%@ · %s",
                        events.physical ? @"键盘" : @"",canvas->locked ? @"鼠标" : @"",info];
            }
            if (![title isEqualToString:window.title]) window.title=title;
        }
        [NSApp updateWindows];
        NSScreen* screen=window.screen;
        foreground=NSApp.isActive && window.isKeyWindow;
        dpi=unsigned(96*window.backingScaleFactor+0.5);
        if (screen) {
            NSNumber* number=screen.deviceDescription[@"NSScreenNumber"];
            monitor=number.unsignedLongLongValue;
            refresh_hz=unsigned(screen.maximumFramesPerSecond);
        }
        const bool hidden = window.miniaturized || !window.visible ||
                            !(window.occlusionState & NSWindowOcclusionStateVisible);
        if (hidden && !events.hidden) [canvas blur];
        if (!hidden && events.hidden) canvas->dirty = true;
        events.hidden = hidden;
        if (canvas->dirty && p->picture && !hidden && !p->paint(events)) return false;
        bool focus = NSApp.isActive && window.isKeyWindow && !hidden &&
                     window.firstResponder == canvas && !canvas->dirty;
        if (!focus && events.active()) [canvas blur];
        events.focus(focus);
        // A focused controller owns a low-latency local cursor. Never
        // overlay its round-trip echo or a second copy of an embedded cursor.
        auto hint=pointer;
        if (hidden || canvas.hidden || canvas->dirty || !events.width ||
            (events.active() && hint.mode==Pointer::separate)) hint={};
        if (!p->positioned || hint!=p->last) {
            const auto v=canvas->viewport;
            const bool show=hint.mode==Pointer::separate && v.width && v.height;
            const bool remote=show || hint.mode==Pointer::embedded;
            if (canvas->remoteCursor!=remote || (remote && !p->positioned)) {
                canvas->remoteCursor=remote;
                [window invalidateCursorRectsForView:canvas];
            }
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            p->marker.hidden=!show;
            if (show) {
                NSPoint pt=[canvas convertPointFromBacking:NSMakePoint(
                    v.left+pixel(hint.x,v.width),v.top+pixel(hint.y,v.height))];
                p->marker.position=[canvas convertPointToLayer:pt];
            }
            [CATransaction commit];
            p->positioned=true;
            p->last=hint;
        }
        return true;
    }
}
void Platform::close_view() {
    if (!p) return;
    @autoreleasepool {
        [p->canvas blur];
        p->window.delegate = nil;
        if (p->canvas) p->canvas->events = nullptr;
        [p->window orderOut:nil];
        [p->window close];
        delete p;
        p = nullptr;
    }
}
bool Platform::clean() const { return !p; }

// The Mac executable cannot serve a desktop or execute remote input.
bool Platform::prompt(const Source&) { return false; }
Decision Platform::decision() const { return Decision::stop; }
bool Platform::indicate() { return false; }
bool Platform::visible() const { return false; }
void Platform::dismiss() {}
bool Platform::capture_open() { return false; }
Capture Platform::acquire(Image&) { return Capture::failed; }
bool Platform::release() { return true; }
void Platform::refresh() {}
void Platform::capture_close() {}
bool Platform::inject(Event, unsigned, unsigned) { return false; }
bool Platform::current_layout(unsigned, unsigned) { return false; }
bool Platform::release_inputs() { return true; }
} // namespace odesk::screen
