function setup_targets()
    local odesk_version = get_config("ODESK_VERSION") or "0.0.0"
    local version_define = "ODESK_VERSION=\"" .. odesk_version .. "\""
    local windows_resource_defines = {
        "ODESK_VERSION_STRING=\"" .. odesk_version .. "\""
    }
    local version_base = odesk_version:gsub("^v", ""):match("^(%d[%d%.]*)") or "0.0.0"
    local version_parts = {}
    for part in version_base:gmatch("%d+") do
        local value = tonumber(part) or 0
        table.insert(version_parts, value <= 65535 and value or 0)
        if #version_parts == 4 then
            break
        end
    end
    while #version_parts < 4 do
        table.insert(version_parts, 0)
    end
    table.insert(windows_resource_defines,
        "ODESK_VERSION_NUMERIC=" .. table.concat(version_parts, ","))

    local function copy_slint_runtime(target)
        if not target:is_plat("windows", "linux") and
            not (target:is_plat("macosx") and target:name() == "odesk") then
            return
        end

        local slint = target:pkg("slint")
        if not slint and target:dep("gui") then
            slint = target:dep("gui"):pkg("slint")
        end
        assert(slint, "the Slint package is required to copy its runtime")
        local runtime_dir = path.join(slint:installdir(), "lib")
        if target:is_plat("linux", "macosx") then
            -- Same-version Slint builds can contain different platform fixes.
            local library = target:is_plat("macosx") and "libslint_cpp.dylib" or "libslint_cpp.so"
            local runtime = path.join(runtime_dir, library)
            assert(os.isfile(runtime), "Slint runtime not found: " .. runtime)
            os.cp(runtime, target:targetdir())
            return
        end
        local runtime_dll = path.join(runtime_dir, "slint_cpp.dll")
        assert(os.isfile(runtime_dll), "Slint runtime not found: " .. runtime_dll)
        import("utils.binary.deplibs")
        local dependencies = deplibs(runtime_dll, {plat = "windows", arch = target:arch()})
        assert(dependencies and #dependencies > 0, "Cannot inspect Slint runtime dependencies: " .. runtime_dll)
        for _, dependency in ipairs(dependencies) do
            local name = path.filename(dependency):lower()
            assert(not (name:match("^vcruntime%d.*%.dll$") or name:match("^msvcp%d.*%.dll$") or
                name:match("^msvcr%d.*%.dll$") or name:match("^concrt%d.*%.dll$")),
                "Slint runtime depends on " .. dependency .. "; rebuild the Slint package with static CRT")
        end
        os.cp(runtime_dll, target:targetdir())
    end

    -- Keep runtime deployment independent of each target's after_build callback.
    rule("odesk.slint_runtime")
        after_build(copy_slint_runtime)
    rule_end()

    -- Amyuni usbmmidd_v2 virtual display driver for headless Windows hosts.
    -- The installer and the portable archive pick it up from the target
    -- directory; the runtime looks for it next to the executables.
    local function copy_usbmmidd_package(target)
        if not target:is_plat("windows") then
            return
        end
        local source = path.join(os.projectdir(), "apps/desktop/resources/windows/usbmmidd_v2")
        assert(os.isfile(path.join(source, "deviceinstaller64.exe")),
            "usbmmidd_v2 driver package not found: " .. source)
        local destination = path.join(target:targetdir(), "usbmmidd_v2")
        os.tryrm(destination)
        os.cp(source, destination)
        -- The embedded VB-Cable installer extracts this package at install time.
        local vb_cable = path.join(os.projectdir(),
            "apps/desktop/resources/windows/VBCABLE_Driver_Pack46.zip")
        assert(os.isfile(vb_cable), "VB-Cable driver package not found: " .. vb_cable)
        os.cp(vb_cable, target:targetdir())
    end

    local odesk_windows_resource = "apps/desktop/resources/windows/odesk.rc"
    if is_config("ODESK_PORTABLE", true) then
        odesk_windows_resource = "apps/desktop/resources/windows/odesk_portable.rc"
    end

    target("rd_log")
        set_kind("object")
        add_rules("odesk.build_identity")
        add_packages("spdlog", {public = true})
        add_files("apps/desktop/src/log/rd_log.cpp")
        add_includedirs("apps/desktop/src/common")
        add_includedirs("apps/desktop/src/log", {public = true})

    -- MiniRTC owns a target named "common". Reusing it merges the two targets
    -- and makes the media library inherit desktop sources and dependencies.
    target("private_file")
        set_kind("static")
        add_files("apps/desktop/src/common/private_file.cpp")
        add_includedirs("apps/desktop/src/common", {public = true})
        add_packages("openssl3", {public = true})
        if is_os("windows") then
            add_syslinks("Advapi32", {public = true})
        end

    target("desktop_credentials")
        set_kind("static")
        add_packages("openssl3", {public = true})
        add_includedirs("apps/desktop/src/common", {public = true})
        add_files("apps/desktop/src/common/credential_store.cpp")
        if is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/credential_store.mm", {mxxflags = "-fobjc-arc"})
            add_frameworks("Foundation", "Security", {public = true})
        elseif is_os("windows") then
            add_deps("rd_log")
            add_syslinks("Advapi32", {public = true})
        elseif is_os("linux") then
            add_syslinks("dl", {public = true})
        end

    target("desktop_common")
        set_kind("object")
        add_deps("rd_log", "odesk_wire")
        add_packages("libyuv", "openssl3")
        add_packages("concurrentqueue")
        add_files("apps/desktop/src/common/*.cpp")
        remove_files("apps/desktop/src/common/private_file.cpp")
        remove_files("apps/desktop/src/common/credential_store.cpp")
        add_deps("private_file", "desktop_credentials")
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/system_info.cpp",
                "apps/desktop/src/platform/windows/screen_lock.cpp",
                "apps/desktop/src/platform/windows/desktop_automation.cpp",
                "apps/desktop/src/platform/windows/drop_directory.cpp")
            add_syslinks("Advapi32", "Wtsapi32", "Ole32", "OleAut32", "Uiautomationcore",
                "PowrProf", {public = true})
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/system_info.cpp",
                "apps/desktop/src/platform/macos/screen_lock.cpp",
                "apps/desktop/src/platform/macos/desktop_automation.mm")
            add_files("apps/desktop/src/platform/macos/drop_directory.mm",
                {mxxflags = "-fobjc-arc"})
            add_frameworks("AppKit", "ApplicationServices", {public = true})
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/system_info.cpp",
                "apps/desktop/src/platform/linux/screen_lock.cpp",
                "apps/desktop/src/platform/linux/desktop_automation.cpp",
                "apps/desktop/src/platform/linux/common/*.cpp")
            add_includedirs("apps/desktop/src/platform/linux/common")
            add_syslinks("Xi", "xcb", {public = true})
            add_packages("atspi", {public = true})
            on_load(function (target)
                if target:pkg("atspi") then target:add("defines", "ODESK_HAS_ATSPI=1") end
            end)
        end
        add_includedirs("apps/desktop/src/common", {public = true})

    target("path_manager")
        set_kind("object")
        if is_config("ODESK_PORTABLE", true) then
            add_defines("ODESK_PORTABLE=1")
        end
        add_deps("rd_log")
        add_files("apps/desktop/src/path_manager/*.cpp")
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/path_backend.cpp")
            add_syslinks("Shell32", "Ole32", {public = true})
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/path_backend.cpp")
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/path_backend.cpp")
        end
        add_includedirs("apps/desktop/src", {public = true})
        add_includedirs("apps/desktop/src/path_manager", {public = true})

    target("path_manager_portable_test")
        set_kind("binary")
        set_default(false)
        set_policy("build.ccache", false)
        add_defines("ODESK_PORTABLE=1")
        add_includedirs("apps/desktop/src", "apps/desktop/src/path_manager")
        add_files("apps/desktop/tests/path_manager_portable_test.cpp",
            "apps/desktop/src/path_manager/path_manager.cpp")
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/path_backend.cpp")
            add_syslinks("Shell32", "Ole32")
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/path_backend.cpp")
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/path_backend.cpp")
        end

    target("macos_keyboard_modifier_state_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src/platform/macos/input")
        add_files("apps/desktop/tests/macos_keyboard_modifier_state_test.cpp")

    if is_os("macosx") then
        target("macos_video_shutdown_test")
            set_kind("binary")
            set_default(false)
            set_languages("c++20")
            add_includedirs("apps/desktop/src")
            add_files("apps/desktop/tests/macos_video_shutdown_test.mm",
                "apps/desktop/src/platform/macos/gui/video_frame_scheduler.mm")
            add_frameworks("Foundation")

        target("macos_keyboard_capturer_test")
            set_kind("binary")
            set_default(false)
            add_includedirs("apps/desktop/src/platform/macos/input",
                "apps/desktop/src/device_controller", "apps/desktop/src/common",
                "apps/desktop/src/log", "libs/wire/include")
            add_files("apps/desktop/tests/macos_keyboard_capturer_test.cpp",
                "apps/desktop/src/platform/macos/input/keyboard/extended_keys.mm")
            add_frameworks("AppKit", "ApplicationServices")
    end

    target("file_transfer_pacing_test")
        set_kind("binary")
        set_default(false)
        set_languages("c++20")
        add_deps("odesk_wire")
        add_includedirs("libs/controller/include")
        add_files("apps/desktop/tests/file_transfer_pacing_test.cpp")

    target("mac_windows_input_test")
        set_kind("binary")
        set_default(false)
        set_languages("c++20")
        add_deps("odesk_wire")
        add_includedirs("apps/desktop/src")
        add_files("apps/desktop/tests/mac_windows_input_test.cpp")

    target("clipboard_session_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src", "libs/wire/include")
        add_files("apps/desktop/tests/clipboard_session_test.cpp")

    target("portable_host_policy_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src")
        add_files("apps/desktop/tests/portable_host_policy_test.cpp")

    target("capture_backend_policy_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src", "apps/desktop/src/screen_capturer")
        add_files("apps/desktop/tests/capture_backend_policy_test.cpp")

    target("cursor_position_test")
        set_kind("binary")
        set_default(false)
        add_deps("odesk_wire")
        add_includedirs("apps/desktop/src/common",
            "apps/desktop/src/gui/runtime")
        add_files("apps/desktop/tests/cursor_position_test.cpp")

    target("single_instance")
        set_kind("object")
        add_includedirs("apps/desktop/src", {public = true})
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/single_instance.cpp")
            add_files("apps/desktop/src/platform/windows/gui/instance_activation.cpp")
            add_syslinks("Advapi32", "User32")
        else
            add_files("apps/desktop/src/platform/common/posix_single_instance.cpp")
            add_files("apps/desktop/src/platform/common/posix_instance_activation.cpp")
        end

    target("repository_structure_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/repository_structure_test.cpp")

    target("connection_status_protocol_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/connection_status_protocol_test.cpp")

    target("video_callback_lifetime_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/video_callback_lifetime_test.cpp")

    target("windows_manifest_resource_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/windows_manifest_resource_test.cpp")

    target("windows_service_mouse_ipc_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/windows_service_mouse_ipc_test.cpp")

    target("windows_unattended_policy_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src")
        add_files("apps/desktop/tests/windows_unattended_policy_test.cpp")

    target("windows_mouse_controller_safety_test")
        set_kind("binary")
        set_default(false)
        add_files("apps/desktop/tests/windows_mouse_controller_safety_test.cpp")

    if is_os("windows") then
        target("windows_keyboard_capturer_test")
            set_kind("binary")
            set_default(false)
            add_includedirs("apps/desktop/src/platform/windows/input",
                "apps/desktop/src/platform/common/input",
                "apps/desktop/src/device_controller", "apps/desktop/src/common",
                "apps/desktop/src/log", "libs/wire/include")
            add_files("apps/desktop/tests/windows_keyboard_capturer_test.cpp")
            add_syslinks("user32")
    end

    if is_os("macosx") then
        target("macos_keyboard_tap_state_test")
            set_kind("binary")
            set_default(false)
            add_includedirs("apps/desktop/src/platform/macos/input",
                "apps/desktop/src/device_controller", "apps/desktop/src/common",
                "apps/desktop/src/log", "libs/wire/include")
            add_files("apps/desktop/tests/macos_keyboard_tap_state_test.cpp",
                "apps/desktop/src/platform/macos/input/keyboard/extended_keys.mm")
            add_frameworks("AppKit", "ApplicationServices")
    end

    target("windows_sas_guard_test")
        set_kind("binary")
        set_default(false)
        add_includedirs("apps/desktop/src/platform/windows/service")
        add_files("apps/desktop/tests/windows_sas_guard_test.cpp")

    target("odesk_ui")
        set_kind("static")
        set_languages("c++20")
        -- Generated bindings are not the video/rendering hot path. Optimizing
        -- them for size avoids expensive inlining of the large UI object tree.
        if is_mode("release") then
            set_optimize("smallest")
        end
        add_packages("slint", {public = true})
        add_rules("slint")
        add_files("apps/desktop/src/gui/ui/odesk_ui.slint")
        if is_os("windows") then
            add_cxxflags("/bigobj")
        end

    target("slint_ui_smoke_test")
        set_kind("binary")
        set_languages("c++20")
        set_default(false)
        if is_os("windows") then
            add_cxxflags("/bigobj")
        end
        add_packages("slint")
        add_deps("odesk_ui")
        add_includedirs("apps/desktop/src/gui", "apps/desktop/src/gui/assets/fonts",
            "apps/desktop/src/gui/assets/localization")
        add_files("apps/desktop/tests/slint_ui_smoke_test.cpp")
        add_rules("odesk.slint_runtime")

    if is_os("linux") then
        target("linux_x11_capture_recovery_test")
            set_kind("binary")
            set_default(false)
            add_packages("libyuv")
            add_includedirs("apps/desktop/src/common", "apps/desktop/src/log",
                "apps/desktop/src/screen_capturer", "apps/desktop/src/device_controller",
                "apps/desktop/src/platform/linux/common", "libs/wire/include",
                "deps/submodules/minirtc/src/api")
            add_syslinks("X11", "Xext", "Xrandr", "Xfixes", "Xtst", "pthread")
            add_files("apps/desktop/tests/linux_x11_capture_recovery_test.cpp")
    end

    if is_os("linux") and is_arch("x86_64") and is_config("USE_CUDA", true) then
        target("linux_cuda_graphics_test")
            set_kind("binary")
            set_default(false)
            add_packages("spdlog")
            add_includedirs("apps/desktop/src", "apps/desktop/src/log",
                "deps/submodules/minirtc/src/api")
            add_files("apps/desktop/tests/linux_cuda_graphics_test.cpp",
                "apps/desktop/src/platform/linux/gui/cuda_graphics.cpp")
    end

    target("slint_stream_render_test")
        set_kind("binary")
        set_languages("c++20")
        set_default(false)
        if is_os("windows") then
            add_cxxflags("/bigobj")
        end
        add_packages("slint")
        add_deps("odesk_ui")
        add_includedirs("apps/desktop/src/gui")
        add_files("apps/desktop/tests/slint_stream_render_test.cpp")
        add_rules("odesk.slint_runtime")

    target("slint_popup_render_test")
        set_kind("binary")
        set_languages("c++20")
        set_default(false)
        if is_os("windows") then
            add_cxxflags("/bigobj")
        end
        add_packages("slint")
        add_deps("odesk_ui")
        add_includedirs("apps/desktop/src/gui", "apps/desktop/src/gui/assets/localization")
        add_files("apps/desktop/tests/slint_popup_render_test.cpp")
        add_rules("odesk.slint_runtime")

    target("version_checker_test")
        set_kind("binary")
        set_default(false)
        add_deps("version_checker")
        add_files("apps/desktop/tests/version_checker_test.cpp")

    target("update_checker_test")
        set_kind("binary")
        set_default(false)
        add_deps("version_checker")
        add_files("apps/desktop/tests/update_checker_test.cpp")

    target("privacy")
        set_kind("object")
        add_deps("rd_log", "odesk_wire")
        add_files("apps/desktop/src/privacy/privacy_controller.cpp")
        add_includedirs("apps/desktop/src/privacy", {public = true})
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/privacy/*.cpp")
            add_deps("odesk_privacy_cursor_helper")
            add_deps("odesk_privacy_window", {inherit = false})
            add_includedirs("apps/desktop/src/platform/windows/input")
            add_syslinks("Wtsapi32", "Ole32", {public = true})
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/privacy/*.mm")
            add_mxxflags("-fobjc-arc")
            add_frameworks("AppKit", "ApplicationServices", {public = true})
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/privacy/*.cpp")
            add_syslinks("Xi", {public = true})
        end

    if is_os("windows") then
        target("odesk_privacy_window")
            set_kind("shared")
            set_runtimes("MT")
            add_files("apps/desktop/src/platform/windows/privacy/band_module/main.cpp")
            add_files("apps/desktop/src/platform/windows/privacy/band_module/privacy_cover_renderer.cpp")
            add_files("apps/desktop/resources/windows/odesk_privacy_window.rc",
                {defines = windows_resource_defines})
            add_syslinks("user32", "gdi32", "dwmapi")

        target("odesk_privacy_cursor_helper")
            set_kind("binary")
            add_files("apps/desktop/src/platform/windows/privacy/cursor_helper/main.cpp")
    end

    target("screen_capturer")
        set_kind("object")
        add_deps("rd_log", "desktop_common", "odesk_wire")
        add_includedirs("apps/desktop/src/screen_capturer", {public = true})
        add_includedirs("deps/submodules/minirtc/src/api", {public = true})
        add_includedirs("deps/submodules/minirtc/src/shared")
        if is_os("windows") then
            add_deps("privacy", "windows_hdr_capture")
            add_packages("libyuv", "nlohmann_json")
            add_files("apps/desktop/src/screen_capturer/captured_nv12_frame.cpp")
            add_files("apps/desktop/src/platform/windows/screen_capturer/screen_capturer_dxgi.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/dxgi_nv12_frames.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/screen_capturer_gdi.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/screen_capturer_win.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/screen_capturer_factory.cpp")
            add_files("apps/desktop/src/platform/windows/virtual_display/usbmmidd_virtual_display.cpp",
                "apps/desktop/src/platform/windows/virtual_display/virtual_display_provisioner.cpp")
            add_includedirs("apps/desktop/src/platform/windows",
                "apps/desktop/src/platform/windows/screen_capturer",
                "apps/desktop/src/platform/windows/service",
                "apps/desktop/src/platform/windows/virtual_display")
            add_syslinks("Setupapi", "RuntimeObject", {public = true})
        elseif is_os("macosx") then
            add_deps("privacy")
            add_mxxflags("-fobjc-arc")
            add_files("apps/desktop/src/platform/macos/screen_capturer/*.cpp",
                "apps/desktop/src/platform/macos/screen_capturer/*.mm",
                "apps/desktop/src/platform/macos/virtual_display/*.mm")
            add_includedirs("apps/desktop/src/platform/macos/screen_capturer")
            -- SCK 采集直接使用 MiniRTC 的分辨率上限工具头文件，该目录默认不对外导出。
            add_includedirs("deps/submodules/minirtc/src/media/resolution_adapter")
        elseif is_os("linux") then
            add_deps("privacy")
            add_packages("libyuv")
            add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_linux.cpp")
            add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_x11.cpp")
            add_files("apps/desktop/src/platform/linux/screen_capturer/display_resolution_linux.cpp")
            add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_drm.cpp")
            add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_factory.cpp")
            if is_config("USE_WAYLAND", true) then
                add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_wayland.cpp")
                add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_wayland_portal.cpp")
                add_files("apps/desktop/src/platform/linux/screen_capturer/screen_capturer_wayland_pipewire.cpp")
            end
            add_includedirs("apps/desktop/src/platform/linux/screen_capturer",
                "apps/desktop/src/platform/linux/common")
        end

    if is_os("linux") then
        target("headless_console")
            set_kind("object")
            add_deps("rd_log", "config_center", "assets")
            add_includedirs("apps/desktop/src", {public = true})
            add_files("apps/desktop/src/platform/linux/headless/headless_console.cpp",
                "apps/desktop/src/platform/linux/headless/headless_settings.cpp")
        target_end()

    end

    target("speaker_capturer")
        set_kind("object")
        add_deps("rd_log", "odesk_wire")
        add_includedirs("apps/desktop/src/speaker_capturer", {public = true})
        add_files("apps/desktop/src/speaker_capturer/speaker_capture_controller.cpp")
        if is_os("windows") then
            add_packages("miniaudio")
            add_syslinks("Mmdevapi", "user32", {public = true})
            add_files("apps/desktop/src/platform/windows/speaker_capturer/*.cpp")
            add_includedirs("apps/desktop/src/platform/windows/speaker_capturer")
        elseif is_os("macosx") then
            add_packages("libsdl3")
            add_files("apps/desktop/src/platform/macos/speaker_capturer/*.cpp")
            add_files("apps/desktop/src/platform/macos/speaker_capturer/*.mm",
                {mxxflags = "-fobjc-arc"})
            add_includedirs("apps/desktop/src/platform/macos/speaker_capturer")
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/speaker_capturer/*.cpp")
            add_includedirs("apps/desktop/src/platform/linux/speaker_capturer")
        end

    target("device_controller")
        set_kind("object")
        add_deps("rd_log", "desktop_common", "odesk_wire")
        add_includedirs("apps/desktop/src/device_controller", {public = true})
        add_includedirs("apps/desktop/src/platform/common/input")
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/input/mouse/*.cpp",
                "apps/desktop/src/platform/windows/input/keyboard/*.cpp",
                "apps/desktop/src/platform/windows/input/windows_input_injector.cpp",
                "apps/desktop/src/platform/windows/input/device_controller_factory.cpp")
            add_includedirs("apps/desktop/src/platform/windows",
                "apps/desktop/src/platform/windows/service",
                "apps/desktop/src/platform/windows/input/mouse",
                "apps/desktop/src/platform/windows/input/keyboard",
                "apps/desktop/src/platform/windows/input")
            add_syslinks("Wtsapi32", {public = true})
        elseif is_os("macosx") then
            add_frameworks("AppKit", "Carbon", {public = true})
            add_files("apps/desktop/src/platform/macos/input/mouse/*.cpp",
                "apps/desktop/src/platform/macos/input/keyboard/*.cpp",
                "apps/desktop/src/platform/macos/input/keyboard/extended_keys.mm",
                "apps/desktop/src/platform/macos/input/device_controller_factory.cpp")
            add_includedirs("apps/desktop/src/platform/macos/input/mouse",
                "apps/desktop/src/platform/macos/input/keyboard",
                "apps/desktop/src/platform/macos/input")
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/input/mouse/*.cpp",
                "apps/desktop/src/platform/linux/input/keyboard/*.cpp",
                "apps/desktop/src/platform/linux/input/wayland_keyboard_state.cpp",
                "apps/desktop/src/platform/linux/input/device_controller_factory.cpp")
            add_syslinks("Xi", {public = true})
            add_includedirs("apps/desktop/src/platform/linux/input/mouse",
                "apps/desktop/src/platform/linux/input/keyboard",
                "apps/desktop/src/platform/linux/input",
                "apps/desktop/src/platform/linux/common")
        end

    target("thumbnail")
        set_kind("object")
        add_packages("libyuv", "openssl3", "nlohmann_json")
        add_deps("rd_log", "desktop_common")
        add_files("apps/desktop/src/thumbnail/*.cpp")
        add_includedirs("apps/desktop/src/thumbnail", {public = true})

    target("autostart")
        set_kind("object")
        add_deps("rd_log")
        add_files("apps/desktop/src/autostart/*.cpp")
        if is_os("windows") then
            if is_config("ODESK_PORTABLE", true) then
                add_defines("ODESK_PORTABLE=1")
            end
            add_files("apps/desktop/src/platform/windows/autostart.cpp")
            add_syslinks("Advapi32", "Ole32", "OleAut32", "Taskschd", {public = true})
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/autostart.mm")
            add_frameworks("Foundation", {public = true})
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/autostart.cpp")
        end
        add_includedirs("apps/desktop/src")
        add_includedirs("apps/desktop/src/autostart", {public = true})

    if is_os("windows") then
        target("windows_unattended_config")
            set_kind("object")
            add_deps("private_file", "rd_log")
            add_packages("nlohmann_json")
            add_files("apps/desktop/src/platform/windows/service/unattended_security.cpp")
            add_files("apps/desktop/src/platform/windows/service/unattended_config.cpp",
                {defines = version_define})
            add_files("apps/desktop/src/platform/windows/service/shared_identity.cpp")
            add_includedirs("apps/desktop/src")
            add_includedirs("apps/desktop/src/platform/windows/service")
            add_syslinks("Advapi32", "Shell32", "Ole32", "Ntdll", {public = true})

        target("windows_unattended_security_test")
            set_kind("binary")
            set_default(false)
            add_deps("windows_unattended_config")
            add_includedirs("apps/desktop/src/platform/windows/service")
            add_files("apps/desktop/tests/windows_unattended_security_test.cpp")

        target("windows_service_lifetime_test")
            set_kind("binary")
            set_default(false)
            add_includedirs("apps/desktop/src/platform/windows/service")
            add_files("apps/desktop/tests/windows_service_lifetime_test.cpp")

        target("windows_autostart_test")
            set_kind("binary")
            set_default(false)
            add_deps("autostart", "rd_log")
            add_includedirs("apps/desktop/src")
            if is_config("ODESK_PORTABLE", true) then
                add_defines("ODESK_PORTABLE=1")
            end
            add_files("apps/desktop/tests/windows_autostart_test.cpp")

        target("windows_runtime_daemon")
            set_kind("static")
            add_includedirs("apps/desktop/src", {public = true})
            add_files("apps/desktop/src/platform/windows/runtime_daemon.cpp")
            add_syslinks("User32", "Shell32", {public = true})
    end

    target("config_center")
        local proxy_port = tonumber(get_config("ODESK_PUBLIC_PROXY_WSS_PORT") or "9099")
        if not proxy_port or proxy_port % 1 ~= 0 or proxy_port < 1 or proxy_port > 65535 then
            raise("ODESK_PUBLIC_PROXY_WSS_PORT must be in 1..65535")
        end
        add_defines("ODESK_PUBLIC_PROXY_WSS_PORT=" .. tostring(proxy_port))
        set_kind("object")
        add_packages("nlohmann_json")
        add_deps("rd_log", "autostart", "private_file", "desktop_credentials")
        if is_os("macosx") then add_frameworks("SystemConfiguration", {public = true}) end
        if is_os("windows") then add_syslinks("winhttp", "crypt32", {public = true}) end
        if is_os("linux") then
            add_deps("linux_runtime_daemon")
        elseif is_os("windows") then
            add_deps("windows_runtime_daemon")
        elseif is_os("macosx") then
            add_deps("macos_runtime_daemon")
        end
        add_files("apps/desktop/src/config_center/*.cpp")
        add_includedirs("apps/desktop/src", "apps/desktop/src/config_center",
            "deps/submodules/minirtc/src/api",
            {public = true})

    if is_os("linux") then
        target("linux_runtime_daemon")
            set_kind("static")
            add_includedirs("apps/desktop/src", {public = true})
            add_files("apps/desktop/src/platform/linux/runtime_daemon.cpp")
            add_syslinks("dl", {public = true})
    end

    if is_os("macosx") then
        target("macos_runtime_daemon")
            set_kind("static")
            add_includedirs("apps/desktop/src", {public = true})
            add_files("apps/desktop/src/platform/macos/runtime_daemon.mm")
            add_mxxflags("-fobjc-arc")
            add_frameworks("AppKit", "CoreFoundation", {public = true})
    end

    target("assets")
        set_kind("headeronly")
        add_includedirs("apps/desktop/src/gui/assets/localization",
            "apps/desktop/src/gui/assets/fonts", {public = true})

    target("https_proxy")
        set_kind("static")
        add_files("apps/desktop/src/network/https_proxy.cpp")
        add_includedirs("apps/desktop/src", {public = true})
        if is_os("macosx") then
            add_syslinks("curl", {public = true})
        else
            add_packages("libcurl", {public = true})
        end

    target("updater_core")
        add_deps("https_proxy", "private_file")
        set_kind("static")
        add_packages("openssl3", "nlohmann_json")
        add_deps("odesk_wire")
        add_includedirs("apps/desktop/src", {public = true})
        local update_key = get_config("ODESK_UPDATE_PUBLIC_KEY") or
            os.getenv("ODESK_UPDATE_PUBLIC_KEY") or ""
        on_load(function ()
            assert(update_key == "" or (#update_key == 64 and update_key:match("^[0-9a-f]+$")),
                "ODESK_UPDATE_PUBLIC_KEY must be a 32-byte lowercase hex Ed25519 public key")
        end)
        add_files("apps/desktop/src/updater/package_download.cpp")
        add_files("apps/desktop/src/updater/update_core.cpp",
            {defines = {version_define, "ODESK_UPDATE_PUBLIC_KEY=\"" .. update_key .. "\""}})
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/updater/*.cpp")
            add_syslinks("Advapi32", "Shell32", "Ole32", {public = true})
        else
            add_files("apps/desktop/src/platform/common/updater_posix.cpp")
            if is_os("macosx") then
                add_files("apps/desktop/src/platform/macos/updater/*.cpp")
                add_syslinks("proc", {public = true})
                add_defines("CPPHTTPLIB_USE_CERTS_FROM_MACOSX_KEYCHAIN")
                add_frameworks("Security", "CoreFoundation", {public = true})
            else
                add_files("apps/desktop/src/platform/linux/updater/*.cpp")
            end
        end

    if not is_config("ODESK_PORTABLE", true) then
        if is_os("windows") then
            -- Embedded in NSIS only. It must run while all installed binaries
            -- (including the installed updater) are being replaced.
            target("odesk_install_files")
                set_kind("binary")
                add_files("apps/desktop/src/platform/windows/installer/install_files.cpp")
                add_files("apps/desktop/resources/windows/odesk_install_files.rc",
                    {defines = windows_resource_defines})
                add_syslinks("Ole32")
        end

        target("odesk_updater")
            set_kind("binary")
            add_deps("updater_core", "single_instance")
            add_packages("nlohmann_json")
            add_files("apps/desktop/src/updater/main.cpp")
            if is_os("windows") then
                add_files("apps/desktop/resources/windows/odesk_updater.rc",
                    {defines = windows_resource_defines})
            end
    end

    target("version_checker")
        set_kind("object")
        add_packages("nlohmann_json", {public = true})
        add_deps("rd_log", "odesk_wire", "updater_core")
        if is_config("ODESK_PORTABLE", true) then
            add_defines("ODESK_PORTABLE=1")
        end
        add_files("apps/desktop/src/version_checker/*.cpp")
        add_includedirs("apps/desktop/src/version_checker", {public = true})

    target("odesk_business")
        set_kind("object")
        add_packages("cpp-httplib", "nlohmann_json")
        add_deps("rd_log")
        add_files("apps/desktop/src/odesk/*.cpp")
        add_includedirs("apps/desktop/src", {public = true})

    target("tools")
        set_kind("object")
        add_deps("rd_log", "desktop_common", "odesk_wire")
        add_files("apps/desktop/src/tools/*.cpp")
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/clipboard.cpp",
                "apps/desktop/src/platform/windows/clipboard_file_offer.cpp")
            add_syslinks("ole32", "shlwapi", "uuid", {public = true})
        elseif is_os("macosx") then
            add_files("apps/desktop/src/platform/macos/clipboard.mm",
                "apps/desktop/src/platform/macos/clipboard_file_offer.mm")
            add_frameworks("CoreServices", {public = true})
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/clipboard.cpp",
                "apps/desktop/src/platform/linux/clipboard_file_offer.cpp",
                "apps/desktop/src/platform/linux/clipboard_fuse2_mount.cpp",
                "apps/desktop/src/platform/linux/clipboard_fuse3_mount.cpp")
            -- Only the FUSE headers are needed at build time. Load the runtime
            -- dynamically so either installed major version can be used.
            add_defines("_FILE_OFFSET_BITS=64")
            add_packages("libsdl3")
        end
        add_includedirs("apps/desktop/src", "apps/desktop/src/tools", {public = true})
        add_includedirs("libs/controller/include", {public = true})

    target("gui")
        set_kind("object")
        add_rules("odesk.about_resources")
        set_languages("c++20")
        -- spdlog 1.14 bundles fmt 10, whose consteval parser is rejected by
        -- current Apple Clang in C++20 mode. Keep the established dependency
        -- version and use fmt's supported runtime-parser fallback here.
        add_defines("FMT_CONSTEVAL=")
        add_packages("slint", {public = true})
        add_packages("libyuv", "tinyfiledialogs", "openssl3", "libsdl3", "nlohmann_json", "asio", "websocketpp")
        add_defines("ASIO_STANDALONE")
        add_files("apps/desktop/src/network/lan/*.cpp")
        if not is_config("ODESK_PORTABLE", true) then
            add_defines("ODESK_HAS_UPDATER=1", {public = true})
            add_deps("updater_core")
            add_files("apps/desktop/src/updater/update_controller.cpp")
        end
        if is_config("ODESK_PORTABLE", true) then
            -- RuntimeState changes layout in portable builds. Consumers of GUI
            -- headers must see the same definition, without affecting its deps.
            add_defines("ODESK_PORTABLE=1", {public = true})
        end
        add_deps("rd_log", "desktop_common", "assets", "config_center", "minirtc",
            "single_instance",
            "path_manager", "screen_capturer", "speaker_capturer",
            "device_controller", "thumbnail", "version_checker", "tools",
            "odesk_wire", "odesk_file_browser", "privacy", "odesk_ui", "odesk_business")
        add_files("apps/desktop/src/gui/render.cpp", "apps/desktop/src/gui/application/gui_application.cpp",
            "apps/desktop/src/gui/rendering/*.cpp",
            "apps/desktop/src/gui/runtime/*.cpp",
            "apps/desktop/src/gui/features/about/*.cpp",
            "apps/desktop/src/gui/features/feedback/*.cpp",
            "apps/desktop/src/platform/common/gui/service_status_runtime.cpp",
            "apps/desktop/src/gui/features/devices/*.cpp", "apps/desktop/src/gui/features/input/*.cpp",
            "apps/desktop/src/gui/features/clipboard/*.cpp", "apps/desktop/src/gui/features/file_transfer/*.cpp",
            "apps/desktop/src/gui/features/settings/*.cpp", "apps/desktop/src/gui/features/gallery/*.cpp")
        -- Only these translation units consume the application version. Keep
        -- version changes out of the flags for media and the rest of the GUI.
        add_files("apps/desktop/src/gui/application/gui_application.cpp",
            "apps/desktop/src/gui/runtime/peer_event_handler.cpp",
            {defines = version_define})
        add_includedirs("apps/desktop/src", "apps/desktop/src/gui", {public = true})
        add_includedirs("apps/desktop/src/platform/common/input")
        if is_os("windows") then
            add_cxxflags("/bigobj")
            add_deps("windows_unattended_config")
            add_files("apps/desktop/src/platform/windows/gui/application/unattended_application.cpp")
            add_files("apps/desktop/src/platform/windows/gui/application/local_host_application.cpp",
                "apps/desktop/src/platform/windows/service/local_host_channel.cpp")
            add_files("apps/desktop/src/platform/windows/unlock/windows_unlock.cpp")
            add_syslinks("Credui", "Crypt32", {public = true})
            add_syslinks("Wtsapi32", "Shell32", "Ole32")
            -- PowerRegisterSuspendResumeNotification（无人值守主机的待机订阅）。
            add_syslinks("PowrProf")
            add_links("opengl32")
            add_syslinks("Comctl32", "Iphlpapi", "Ws2_32", "Advapi32", {public = true})
            add_files("apps/desktop/src/platform/windows/gui/tray/win_tray.cpp",
                "apps/desktop/src/platform/windows/gui/slint_backend.cpp",
                "apps/desktop/src/platform/windows/gui/d3d11_opengl_video.cpp",
                "apps/desktop/src/platform/windows/gui/folder_dialog.cpp",
                "apps/desktop/src/platform/windows/gui/window_icons.cpp",
                "apps/desktop/src/platform/windows/gui/window_taskbar.cpp",
                "apps/desktop/src/platform/windows/gui/native_cursor_win.cpp",
                "apps/desktop/src/platform/windows/gui/session_end_observer.cpp",
                "apps/desktop/src/platform/windows/gui/slint_renderer_probe.cpp",
                "apps/desktop/src/platform/common/gui/opengl_video_renderer.cpp",
                "apps/desktop/src/platform/common/gui/cuda_driver.cpp",
                "apps/desktop/src/platform/common/gui/cuda_opengl_interop.cpp",
                "apps/desktop/src/platform/common/gui/video_renderer_factory_opengl.cpp",
                "apps/desktop/src/platform/windows/gui/runtime/windows_service_runtime.cpp",
                "apps/desktop/src/platform/windows/gui/runtime/vb_cable_setup.cpp",
                "apps/desktop/src/platform/windows/gui/runtime/session_microphone_defaults.cpp",
                "apps/desktop/src/platform/windows/gui/stream_fullscreen.cpp",
                "apps/desktop/src/platform/windows/gui/stream_titlebar.cpp",
                "apps/desktop/src/platform/windows/gui/window_fullscreen_shortcut.cpp",
                "apps/desktop/src/platform/windows/gui/application/portable_service_integration.cpp")
            add_includedirs("apps/desktop/src/platform/common/gui",
                "apps/desktop/src/platform/windows/gui/tray")
            add_includedirs("apps/desktop/src/platform/windows/service")
        elseif is_os("macosx") then
            add_files("apps/desktop/resources/macos/odesk.icns",
                "apps/desktop/resources/macos/status_item.svg",
                {rule = "utils.bin2c", nozeroend = true})
            add_files("apps/desktop/src/platform/macos/gui/runtime/*.mm",
                "apps/desktop/src/platform/macos/gui/tray/*.mm",
                "apps/desktop/src/platform/macos/gui/window_drag_mac.mm",
                "apps/desktop/src/platform/macos/gui/metal_video_renderer.mm",
                "apps/desktop/src/platform/macos/gui/video_frame_scheduler.mm",
                "apps/desktop/src/platform/macos/gui/video_renderer_factory_metal.mm")
            add_files("apps/desktop/src/platform/macos/gui/native_cursor_mac.mm",
                {mxxflags = "-fobjc-arc"})
            add_frameworks("Security", "UniformTypeIdentifiers", {public = true})
            add_includedirs("apps/desktop/src/platform/macos/gui",
                "apps/desktop/src/platform/macos/gui/tray")
        elseif is_os("linux") then
            add_links("GL")
            add_syslinks("fribidi", {public = true})
            add_deps("headless_console")
            add_files("apps/desktop/src/platform/linux/linux_unlock.cpp",
                "apps/desktop/src/platform/linux/x11_greeter.cpp",
                "apps/desktop/src/platform/linux/gui/x11_login_application.cpp")
            add_syslinks("systemd", {public = true})
            remove_files("apps/desktop/src/gui/features/devices/virtual_microphone.cpp")
            add_files("apps/desktop/src/platform/linux/virtual_microphone/odesk_microphone.cpp",
                "apps/desktop/src/platform/linux/gui/tray/linux_tray.cpp",
                "apps/desktop/src/platform/linux/gui/wayland_activation.cpp",
                "apps/desktop/src/platform/linux/gui/cuda_graphics.cpp",
                "apps/desktop/src/platform/common/gui/opengl_video_renderer.cpp",
                "apps/desktop/src/platform/common/gui/cuda_driver.cpp",
                "apps/desktop/src/platform/common/gui/cuda_opengl_interop.cpp",
                "apps/desktop/src/platform/common/gui/video_renderer_factory_opengl.cpp")
            add_includedirs("apps/desktop/src/platform/common/gui",
                "apps/desktop/src/platform/linux/gui/tray",
                "apps/desktop/src/platform/linux/common")
        end

    if is_os("windows") then
        target("update_exit_timeout_test")
            set_kind("binary")
            set_default(false)
            add_includedirs("apps/desktop/src")
            add_files("apps/desktop/tests/update_exit_timeout_test.cpp")

        target("windows_hdr_capture")
            set_kind("static")
            add_files("apps/desktop/src/platform/windows/screen_capturer/hdr_capture.cpp")
            add_includedirs("apps/desktop/src/platform/windows/screen_capturer")
            add_syslinks("d3dcompiler", "d3d11", "dxgi", "user32", {public = true})

        target("wgc_plugin")
            set_kind("shared")
            add_packages("libyuv")
            add_deps("rd_log", "path_manager", "odesk_wire", "windows_hdr_capture")
            add_defines("ODESK_WGC_PLUGIN_BUILD=1")
            -- Keep the project on C++17 while C++/WinRT still falls back to
            -- MSVC's deprecated experimental coroutine header.
            add_defines("_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS")
            add_links("windowsapp")
            add_files("apps/desktop/src/platform/windows/screen_capturer/screen_capturer_wgc.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/wgc_session_impl.cpp",
                "apps/desktop/src/platform/windows/screen_capturer/wgc_plugin_entry.cpp")
            add_files("apps/desktop/resources/windows/wgc_plugin.rc",
                {defines = windows_resource_defines})
            add_includedirs("apps/desktop/src/common", "apps/desktop/src/screen_capturer",
                "apps/desktop/src/platform/windows/screen_capturer",
                "deps/submodules/minirtc/src/api")

        target("odesk_unlock")
            set_kind("shared")
            set_languages("c++20")
            add_files("apps/desktop/src/platform/windows/unlock/*.cpp",
                "apps/desktop/src/platform/windows/unlock/credential_provider.def")
            add_includedirs("apps/desktop/src/platform/windows/unlock")
            add_syslinks("Advapi32", "Wtsapi32", "Credui", "Crypt32", "Secur32", "Shlwapi", "Ole32", "Uuid")

        target("odesk_service")
            set_kind("binary")
            add_packages("nlohmann_json")
            add_includedirs("libs/wire/include")
            add_deps("rd_log", "path_manager", "windows_unattended_config",
                "single_instance", "autostart")
            if is_config("ODESK_PORTABLE", true) then
                add_defines("ODESK_PORTABLE=1")
            end
            add_links("Advapi32", "Wtsapi32", "Ole32", "Userenv")
            add_files("apps/desktop/src/platform/windows/service/main.cpp",
                "apps/desktop/src/platform/windows/service/service_host.cpp",
                "apps/desktop/src/platform/windows/service/rdp_session_handoff.cpp")
            add_files("apps/desktop/resources/windows/odesk_service.rc",
                {defines = windows_resource_defines})
            add_includedirs("apps/desktop/src/platform/windows/service",
                "apps/desktop/src/platform/windows/screen_capturer")

        target("odesk_session_helper")
            set_kind("binary")
            add_deps("wgc_plugin", {inherit = false})
            add_packages("libyuv", "nlohmann_json")
            add_deps("rd_log", "path_manager", "windows_hdr_capture")
            add_links("Advapi32", "User32", "Wtsapi32", "Gdi32", "Setupapi",
                  "d3d11", "dxgi", "RuntimeObject")
            add_files("apps/desktop/src/platform/windows/service/session_helper_main.cpp")
            add_files("apps/desktop/src/platform/windows/virtual_display/usbmmidd_virtual_display.cpp")
            add_files("apps/desktop/resources/windows/odesk_session_helper.rc",
                {defines = windows_resource_defines})
            add_includedirs("apps/desktop/src/common",
                  "apps/desktop/src/screen_capturer", "deps/submodules/minirtc/src/api",
                "apps/desktop/src/platform/windows/service",
                "apps/desktop/src/platform/windows/screen_capturer",
                "apps/desktop/src/platform/windows/virtual_display")
            add_includedirs("apps/desktop/src/platform/windows/input",
                "apps/desktop/src/platform/common/input")
            add_includedirs("libs/wire/include")
    end

    target("odesk")
        set_kind("binary")
        add_deps("rd_log", "desktop_common", "gui", "single_instance")
        if not is_config("ODESK_PORTABLE", true) then
            add_deps("odesk_updater", {inherit = false})
        end
        add_files("apps/desktop/src/app/*.cpp")
        add_includedirs("apps/desktop/src", "apps/desktop/src/app", {public = true})
        if is_os("windows") then
            add_files("apps/desktop/src/platform/windows/service/autostart_control.cpp",
                "apps/desktop/src/platform/windows/service/autostart_state.cpp")
            add_files("apps/desktop/src/platform/windows/service/service_host.cpp",
                "apps/desktop/src/platform/windows/service/rdp_session_handoff.cpp")
            add_includedirs("apps/desktop/src/platform/windows/service",
                "apps/desktop/src/platform/windows/screen_capturer")
            add_links("Advapi32", "Wtsapi32", "Ole32", "Oleacc", "Userenv")
            add_deps("wgc_plugin", "odesk_service", "odesk_session_helper")
            if not is_config("ODESK_PORTABLE", true) then
                add_deps("odesk_unlock", "odesk_install_files", {inherit = false})
            end
            add_files(odesk_windows_resource, {defines = windows_resource_defines})
            before_build(function(target)
                import("core.project.depend")
                -- RC does not report files embedded via RCDATA as dependencies.
                local script = path.join(os.projectdir(), "apps/desktop/resources/windows/install_vb_cable.ps1")
                local object = target:objectfile(odesk_windows_resource)
                depend.on_changed(function() os.tryrm(object) end,
                    {dependfile = target:dependfile(object) .. ".vbcable", files = {script}, values = {hash.sha256(script)}})
            end)
        elseif is_os("macosx") then
            -- xmake run 直接运行裸可执行文件时，TCC 同样需要用途说明。
            add_ldflags("-Wl,-sectcreate,__TEXT,__info_plist," ..
                path.join(os.projectdir(), "apps/desktop/resources/macos/microphone_usage.plist"), {force = true})
        elseif is_os("linux") then
            add_files("apps/desktop/src/platform/linux/headless/headless_session.cpp")
        end
        add_rules("odesk.slint_runtime")
        if is_os("macosx") then
            after_build(function(target)
                import("core.project.depend")
                local desktop = path.join(os.projectdir(), "apps/desktop")
                local script = path.join(desktop, "scripts/macos/bundle_microphone.sh")
                local package = path.join(target:targetdir(), "OdeskMicrophone.pkg")
                depend.on_changed(function()
                    os.vrunv("bash", {script, package})
                end, {dependfile = target:dependfile(package), changed = not os.isfile(package),
                    files = {script, path.join(desktop, "resources/macos/odeskMicrophone-Info.plist"),
                        path.join(desktop, "src/platform/macos/virtual_microphone/odesk_microphone.cpp")}})
            end)
        elseif is_os("windows") then
            after_build(copy_usbmmidd_package)
        end
end
