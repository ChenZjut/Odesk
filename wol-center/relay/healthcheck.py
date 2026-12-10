import sys
import urllib.error
import urllib.request

URL = "http://121.40.139.130:8080/api/health"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def main():
    opener = urllib.request.build_opener(NoRedirect)
    try:
        resp = opener.open(URL, timeout=8)
        return 0 if resp.status == 200 else 1
    except urllib.error.HTTPError as exc:
        # 302 说明被校园网 Portal 劫持，重启网络无效。
        if 300 <= exc.code < 400:
            return 2
        return 1
    except Exception:
        return 1


if __name__ == "__main__":
    sys.exit(main())
