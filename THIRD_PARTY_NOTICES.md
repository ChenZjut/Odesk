# Third-Party Notices

This file summarizes the third-party components known to be distributed with
Odesk. It is not exhaustive; release artifacts must include this file, the
component licenses listed below, and the notices required by each dependency.

## Bundled or linked components

| Component | Location | License | Notes |
| --- | --- | --- | --- |
| MiniRTC | `desktop/deps/submodules/minirtc/` | LGPL-3.0-only | Modifications are published; release must ship a replaceable shared library. |
| NVIDIA NVENC interface headers | `desktop/deps/submodules/minirtc/thirdparty/nvcodec/interface/` | MIT-style | Copyright 2010-2022 NVIDIA. |
| NVIDIA SDK samples / binaries | `desktop/deps/submodules/minirtc/src/media/nvcodec/` | NVIDIA SDK EULA | **Unresolved.** Do not include in a release until the SDK 12.0 EULA is reviewed and confirmed. |
| WebRTC | `desktop/deps/submodules/minirtc/thirdparty/webrtc/` | BSD-3-Clause | See the license file in the component directory. |
| inih | `desktop/deps/submodules/minirtc/src/inih/` | BSD-3-Clause | See the license file in the component directory. |
| OpenSSL 3.x | xmake package `openssl3` | Apache-2.0 | Include the OpenSSL license and notices in release packages. |

## Package-manager dependencies

- `desktop/xmake-requires.lock` pins the resolved xmake package graph. The lock
  file does not record licenses; verify each package against its xmake-repo
  manifest before release.
- `web/package-lock.json` contains npm dependencies. Most are MIT-licensed, but
  the full dependency tree must be audited before distribution.

## MiniRTC notices

The MiniRTC component keeps its own third-party notice file at
`desktop/deps/submodules/minirtc/THIRD_PARTY_NOTICES.md`. Release packages that
include MiniRTC must include that file as well.

## Release requirement

A release is not compliant unless it includes:

- this file;
- the full license text for every bundled component;
- the MiniRTC shared library and its source-availability statement;
- no NVIDIA SDK sample or binary whose EULA has not been confirmed.
