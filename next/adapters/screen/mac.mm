#include "adapters/screen/apple.hpp"
#include "adapters/screen/mac_keys.hpp"
#include <AppKit/AppKit.h>
#include <QuartzCore/CATransaction.h>
#include <new>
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
    Viewport viewport;
    bool closed, dirty;
    NSTimeInterval since;
@private
    Shortcuts shortcuts;
    NSString* marked;
    NSRange selection;
    double dx, dy;
}
- (void)blur;
@end

@implementation OdeskCanvas
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }
- (void)blur {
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
    if (button == wheel) {
        double scale = event.hasPreciseScrollingDeltas ? 3.0 : 120.0;
        dy += event.scrollingDeltaY*scale;
        dx -= event.scrollingDeltaX*scale;
        auto scroll = [&](double& delta, unsigned k) {
            int ticks = int(delta > 1200 ? 1200 : delta < -1200 ? -1200 : delta);
            if (!ticks) return;
            events->push({k,ticks > 0,point,unsigned(ticks < 0 ? -ticks : ticks)});
            delta = delta-double(int(delta));
        };
        scroll(dy,wheel);
        scroll(dx,horizontal);
    } else events->push({button,bool(down),point});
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
    if ((e.modifierFlags & mods) || (![self hasMarkedText] && special(shortcut(e.keyCode))))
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
    if (!events || !events->active() || !self.window.isKeyWindow || !NSApp.isActive) return;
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
    Renderer renderer;
    NSWindow* window = nil;
    OdeskCanvas* canvas = nil;
    CAMetalLayer* layer = nil;
    CVPixelBufferRef picture = nullptr; // borrowed from decoder, never leaves main thread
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
        canvas.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        p->layer = [CAMetalLayer layer];
        p->layer.device = gpu;
        p->layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
        canvas.layer = p->layer;
        canvas.wantsLayer = YES;
        window.contentView = canvas;
        window.delegate = canvas;
        [window center];
        [window makeFirstResponder:canvas];
        [window makeKeyAndOrderFront:nil];
        if (@available(macOS 14.0,*)) [NSApp activate];
        else [NSApp activateIgnoringOtherApps:YES];
        return true;
    }
}
bool Platform::render(const Unit& unit, bool restart) {
    @autoreleasepool {
        if (restart) {
            [p->canvas blur];
            p->enabled = false;
            p->window.title = @"Odesk · 仅观看";
        }
        p->picture = p->decoder.decode(unit,restart);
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
        for (int i = 0; i < 64 && !canvas->closed; ++i) {
            NSEvent* e = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:NSDate.distantPast
                                             inMode:NSDefaultRunLoopMode dequeue:YES];
            if (!e) break;
            [NSApp sendEvent:e];
        }
        if (canvas->closed) return false;
        [NSApp updateWindows];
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
void Platform::release() {}
void Platform::capture_close() {}
bool Platform::inject(Event, unsigned, unsigned) { return false; }
bool Platform::current_layout(unsigned, unsigned) { return false; }
bool Platform::release_inputs() { return true; }
} // namespace odesk::screen
