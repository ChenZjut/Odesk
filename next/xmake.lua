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

target("empty")
    set_kind("binary")
    add_files("apps/empty.cpp")

target("desktop")
    set_kind("binary")
    add_files("apps/desktop.cpp", "desktop/view.cpp")

target("server")
    set_kind("binary")
    add_files("server/main.cpp")

target("session")
    set_kind("static")
    add_files("session/coordinator.cpp")

target("replay")
    set_kind("binary")
    add_deps("session")
    add_files("tests/replay.cpp", "desktop/view.cpp")

target("web")
    set_kind("phony")
    on_build(function (target)
        os.mkdir(target:targetdir() .. "/web")
        os.cp("web/index.html", target:targetdir() .. "/web/index.html")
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
