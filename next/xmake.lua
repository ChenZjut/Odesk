set_project("odesk-next")
set_xmakever("3.1.3")
set_languages("cxx20")
add_rules("mode.debug", "mode.release")
set_targetdir("build/$(plat)-$(arch)/$(mode)")
add_includedirs(".")

option("rtc_sdk")
    set_default("")
    set_showmenu(true)
    set_description("Verified WebRTC SDK path from tools/sdk.py (runtime probe only)")
option_end()

option("h264_probe")
    set_default(false)
    set_showmenu(true)
    set_description("Build isolated OpenH264 test from tools/openh264.py")
option_end()

option("channel_sdk")
    set_default("")
    set_showmenu(true)
    set_description("04C DataChannel C ABI probe prepared by tools/channel.py")
option_end()

option("screen_probe")
    set_default(false)
    set_showmenu(true)
    set_description("Build 05A/B screen pair and replay tests with channel_sdk and h264_probe")
option_end()

if has_config("h264_probe") then
    local src = "build/openh264/codec/"
    for _, part in ipairs({"decoder", "encoder", "processing", "common"}) do
        target("oh_" .. part)
        set_kind("static")
        set_languages("cxx17")
        set_warnings("none")
        for _, dir in ipairs({"api/wels", "common/inc", "processing/interface",
                              "processing/src/common", "processing/src/adaptivequantization",
                              "processing/src/downsample", "processing/src/scrolldetection",
                              "processing/src/vaacalc"}) do
            add_includedirs(src .. dir)
        end
        if part == "encoder" or part == "decoder" then
            add_includedirs(src .. part .. "/core/inc", src .. part .. "/plus/inc")
        end
        add_files(src .. part .. "/**.cpp")
    end
    target("h264")
        set_kind("binary")
        add_files("tests/h264.cpp", "adapters/screen/codec.cpp")
        add_includedirs(src .. "api/wels")
        add_deps("oh_encoder", "oh_decoder", "oh_processing", "oh_common")
        if is_plat("linux") then add_syslinks("pthread", "m") end
end

target("empty")
    set_kind("binary")
    add_files("apps/empty.cpp")

target("receiver_test")
    set_kind("binary")
    add_files("tests/receiver.cpp")

if is_plat("windows","mingw") then
    target("window_test")
        set_kind("binary")
        set_default(false)
        add_files("tests/window.cpp","adapters/screen/windows.cpp","adapters/screen/dxgi.cpp")
        add_syslinks("user32","gdi32","d3d11","dxgi","dxguid","wtsapi32","dwmapi")
        if is_plat("windows") then add_cxflags("/utf-8") end
end

target("cadence_test")
    set_kind("binary")
    add_files("tests/cadence.cpp")

target("formats_test")
    set_kind("binary")
    add_files("tests/formats.cpp")

option("codec_sdk")
    set_default("")
    set_showmenu(true)
    set_description("Optional local FFmpeg SDK prefix for the isolated codec_worker")
option_end()
if get_config("codec_sdk") and #get_config("codec_sdk") > 0 then
    target("codec_worker")
        set_kind("binary")
        set_default(false)
        add_files("adapters/screen/codec_worker.cpp")
        add_sysincludedirs(path.join(get_config("codec_sdk"), "include"))
        add_linkdirs(path.join(get_config("codec_sdk"), "lib"))
        add_links("avcodec", "avutil")
        if is_plat("windows", "mingw") then add_syslinks("d3d11","dxgi","dxguid") end
end

target("wire")
    set_kind("static")
    add_files("wire/protocol.cpp", "wire/delivery.cpp")

target("contract")
    set_kind("binary")
    add_deps("wire")
    add_files("tests/contract.cpp")

target("tool")
    set_kind("binary")
    add_deps("wire")
    add_files("apps/tool.cpp")

target("desktop")
    set_kind("binary")
    add_deps("wire")
    add_files("apps/desktop.cpp", "desktop/view.cpp")

target("server")
    set_kind("binary")
    add_deps("signaling")
    add_files("server/main.cpp")

target("session")
    set_kind("static")
    add_files("session/coordinator.cpp")

target("devices")
    set_kind("static")
    add_files("devices/target.cpp", "devices/directory.cpp", "devices/checkpoint.cpp", "devices/legacy.cpp")
    if is_plat("windows", "mingw") then add_syslinks("ws2_32", {public = true}) end

target("directory")
    set_kind("binary")
    add_deps("devices", "session")
    add_files("tests/directory.cpp")

target("signaling")
    set_kind("static")
    add_deps("devices", "wire")
    add_files("signaling/crypto.cpp", "signaling/login.cpp", "signaling/broker.cpp", "signaling/client.cpp")
    if is_plat("windows", "mingw") then add_syslinks("bcrypt", {public = true}) end
    if is_plat("macosx") then add_frameworks("Security", "CoreFoundation", {public = true}) end
    if is_plat("linux") then add_syslinks("crypto", {public = true}) end

target("signal_test")
    set_kind("binary")
    add_deps("signaling")
    add_files("tests/signaling.cpp")

if get_config("channel_sdk") and get_config("channel_sdk") ~= "" then
    local channel = get_config("channel_sdk")
    target("endpoint")
        set_kind("binary")
        add_deps("signaling")
        add_files("apps/endpoint.cpp", "adapters/channel/channel.cpp")
        add_sysincludedirs(path.join(channel, "include"))
        add_linkdirs(path.join(channel, "lib"))
        add_links("datachannel")
        if is_plat("windows", "mingw") then
            after_build(function (target)
                os.cp(path.join(channel, "bin/datachannel.dll"), target:targetdir())
            end)
        else
            add_rpathdirs(path.join(channel, "lib"))
        end
end

if has_config("screen_probe") and has_config("h264_probe") and
   get_config("channel_sdk") and get_config("channel_sdk") ~= "" then
    local channel = get_config("channel_sdk")
    local opus = "build/opus-1.5.2/"
    includes(opus.."portable.lua")
    target("audio_test")
        set_kind("binary")
        add_deps("speech")
        add_files("tests/audio.cpp")
        if is_plat("linux") then add_syslinks("m") end
    target_end()
    for _, name in ipairs({"screen_test", "screen"}) do
        if name == "screen_test" or is_plat("windows", "mingw", "macosx") then
            target(name)
                set_kind("binary")
                add_defines("ODESK_SCREEN")
                if is_plat("windows", "mingw") then
                    add_defines("ODESK_WEB_RTC")
                    add_files("adapters/screen/texture.cpp")
                    add_syslinks("d3d11","dxgi","dxguid")
                end
                add_deps("speech", "signaling", "oh_encoder", "oh_decoder", "oh_processing", "oh_common")
                add_files("apps/endpoint.cpp", "apps/screen.cpp", "adapters/channel/channel.cpp", "adapters/screen/worker.cpp",
                          "adapters/screen/codec.cpp")
                add_sysincludedirs(path.join(channel, "include"), "build/openh264/codec/api/wels")
                add_linkdirs(path.join(channel, "lib"))
                add_links("datachannel")
                if is_plat("macosx") then
                    add_defines("ODESK_MAC_VIEW")
                    add_mxxflags("-std=c++20", "-fobjc-arc", "-fblocks", {force = true})
                    add_files("adapters/screen/apple.mm")
                    add_frameworks("Foundation", "CoreMedia", "VideoToolbox", "CoreVideo", "Metal", "QuartzCore")
                end
                if name == "screen_test" then
                    add_defines("ODESK_SCREEN_TEST")
                    add_files("tests/audio_source.cpp", "tests/screen_source.cpp", "tests/screen_resources.cpp", "tests/duplex.cpp")
                    if is_plat("windows", "mingw") then add_syslinks("psapi") end
                    if is_plat("macosx") then
                        add_defines("ODESK_MAC_TEST")
                        add_files("tests/screen_apple.mm")
                    end
                elseif is_plat("macosx") then
                    add_frameworks("AppKit", "CoreGraphics")
                    add_files("adapters/screen/mac.mm","adapters/audio/mac.mm")
                    add_frameworks("AVFoundation","CoreAudio","AudioToolbox")
                    add_ldflags("-Wl,-sectcreate,__TEXT,__info_plist,"..path.absolute("adapters/audio/microphone.plist"), {force=true})
                else
                    add_files("adapters/screen/windows.cpp", "adapters/screen/dxgi.cpp","adapters/audio/windows.cpp")
                    add_syslinks("ole32","uuid","ksuser")
                    add_syslinks("user32", "gdi32", "d3d11", "dxgi", "dxguid", "wtsapi32", "dwmapi")
                    if is_plat("windows") then add_cxflags("/utf-8") end
                end
                if is_plat("windows", "mingw") then
                    after_build(function (target)
                        os.cp(path.join(channel, "bin/datachannel.dll"), target:targetdir())
                    end)
                else
                    add_rpathdirs(path.join(channel, "lib"))
                    if is_plat("linux") then add_syslinks("pthread", "m") end
                end
            target_end()
        end
    end
end

target("trace")
    set_kind("static")
    add_files("trace/recorder.cpp")

target("replay")
    set_kind("binary")
    add_deps("session", "wire", "trace")
    add_files("tests/replay.cpp", "tests/observations.cpp", "desktop/view.cpp")

target("web")
    set_kind("phony")
    on_build(function (target)
        os.mkdir(target:targetdir() .. "/web")
        os.cp("web/index.html", target:targetdir() .. "/web/index.html")
        for _, file in ipairs({"style.css", "entry.mjs", "binding.mjs", "session.mjs", "scene.mjs", "arrival.mjs", "receive.mjs"}) do
            os.cp("web/" .. file, target:targetdir() .. "/web/" .. file)
        end
        os.cp("web/wire.mjs", target:targetdir() .. "/web/wire.mjs")
        os.cp("web/schema.mjs", target:targetdir() .. "/web/schema.mjs")
        os.cp("web/recent.mjs", target:targetdir() .. "/web/recent.mjs")
        os.cp("web/login.mjs", target:targetdir() .. "/web/login.mjs")
    end)

if get_config("rtc_sdk") and get_config("rtc_sdk") ~= "" then
    local sdk = get_config("rtc_sdk")
    target("native")
        set_kind("binary")
        add_files("apps/native.cpp", "desktop/view.cpp", "adapters/webrtc/runtime.cpp")
        add_sysincludedirs(path.join(sdk, "include"), path.join(sdk, "include/third_party/abseil-cpp"))
        add_linkdirs(path.join(sdk, "lib"))
        add_links("webrtc")
        add_defines("NDEBUG")
        if is_plat("windows") then
            set_runtimes("MT")
            add_defines("WEBRTC_WIN", "NOMINMAX", "WIN32_LEAN_AND_MEAN")
            add_syslinks("ws2_32", "winmm", "iphlpapi", "secur32", "crypt32", "bcrypt",
                         "advapi32", "user32", "ole32", "shell32", "ntdll", "dbghelp")
        elseif is_plat("macosx") then
            add_defines("WEBRTC_POSIX", "WEBRTC_MAC")
            add_frameworks("Foundation", "Security", "CoreFoundation", "SystemConfiguration")
        elseif is_plat("linux") then
            add_defines("WEBRTC_POSIX", "WEBRTC_LINUX")
            add_syslinks("pthread", "dl", "m")
        end
end
