"""Build a loopback-only TURN fixture from the same verified source as the channel."""
import argparse
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

from channel import BASE, SOURCE, verified


def isolate(server):
    # The pinned ICE agent filters its SDP but can still try host -> relay checks.
    # Model two firewalled endpoints. Only two live TURN allocations can be peers.
    source = server.read_text(encoding="utf8")
    acl = """
static bool fixture_peer(juice_server_t *server, const addr_record_t *peer) {
    for (int i = 0; i < server->allocs_count; ++i) {
        server_turn_alloc_t *a = server->allocs + i;
        addr_record_t local;
        if (a->state == SERVER_TURN_ALLOC_FULL && !udp_get_bound_addr(a->sock, &local)
            && addr_record_is_equal(&local, peer, true)) return true;
    }
    return false;
}
"""
    anchor = "int server_forward(juice_server_t *server, server_turn_alloc_t *alloc) {"
    for marker, rule in [(anchor, acl), ("// RFC 5766 8. Permissions:", "if (!fixture_peer(server, &record)) continue;"),
                         ("int ret = udp_sendto(alloc->sock, msg->data", "if (!fixture_peer(server, peer)) return -1;"),
                         ("int ret = udp_sendto(alloc->sock, buf,", "if (!fixture_peer(server, &record)) return -1;")]:
        if source.count(marker) != 1:
            raise ValueError("unexpected TURN fixture source")
        source = source.replace(marker, rule + "\n" + marker)
    server.write_text(source, encoding="utf8")


def build(out, archive, zig):
    windows = sys.platform == "win32"
    with tempfile.TemporaryDirectory(dir=out) as work:
        root = Path(work)
        with zipfile.ZipFile(verified(archive, SOURCE, root, BASE + "libdatachannel-v0.25.0.zip")) as z:
            for dep in ("libjuice", "libsrtp"):
                (out / (dep+"-LICENSE")).write_bytes(z.read("deps/"+dep+"/LICENSE"))
            for item in z.namelist():
                if item.startswith(("deps/libjuice/src/", "deps/libjuice/include/")):
                    z.extract(item, root)
        src = root / "deps/libjuice"
        isolate(src / "src/server.c")
        cc = ["zig", "cc"] if zig else ["gcc" if windows else "cc"]
        flags = ["-O2", "-DJUICE_STATIC", "-I" + str(src / "include"), "-I" + str(src / "include/juice")]
        if windows:
            flags.extend(["-DWIN32_LEAN_AND_MEAN"])
        else:
            flags.extend(["-pthread", "-D_GNU_SOURCE"])
        libs = ["-lws2_32", "-lbcrypt", "-liphlpapi"] if windows else []
        target = out / ("turn_test.exe" if windows else "turn_test")
        test = Path(__file__).resolve().parents[1] / "tests/turn.c"
        subprocess.run(cc + flags + sorted((src / "src").glob("*.c")) + [test] + libs + ["-o", target],
                       check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--zig", action="store_true")
    args = parser.parse_args()
    build(args.out.resolve(), args.archive, args.zig)
