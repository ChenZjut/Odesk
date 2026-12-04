-- Xmake proxy PAC for internal dependency mirrors.
--
-- Usage (register once per machine):
--   xmake g --proxy_pac=<absolute-path-to-this-file>
--   set ODESK_MIRROR_HOST=git-mirror.example.com   (Windows)
--   export ODESK_MIRROR_HOST=git-mirror.example.com (Linux/macOS)
--
-- The mirror host must serve GitHub paths verbatim, keep commits/tags, and
-- return source archives directly instead of redirecting to codeload.github.com.
-- When ODESK_MIRROR_HOST is unset, URLs are returned unchanged.

function mirror(url)
    local host = os.getenv("ODESK_MIRROR_HOST")
    if not host or host == "" then
        return url
    end
    local mirrored = url:gsub("^https://github%.com/", "https://" .. host .. "/")
    mirrored = mirrored:gsub("^https://raw%.githubusercontent%.com/", "https://" .. host .. "/raw/")
    mirrored = mirrored:gsub("^git@github%.com:", "git@" .. host .. ":")
    return mirrored
end
