# -*- coding: utf-8 -*-
"""game_cdp.py "<js expression>" | @file.js - evaluate JS in the live StatCollectorView page (wotstat CDP mod on :9222) and print the result.
("@path" reads the expression from a file: no shell quoting trouble.)
The mod looks the view up by the literal path (with '#'), which no ws library sends -> tiny hand-made websocket client.
Only ONE client at a time."""
import base64, io, json, os, socket, struct, sys, urllib.request


def connect(view_id):
    s = socket.create_connection(("127.0.0.1", 9222), timeout=30)
    key = base64.b64encode(os.urandom(16)).decode()
    req = ("GET /ws/%s HTTP/1.1\r\nHost: localhost:9222\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
           "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n") % (view_id, key)
    s.sendall(req.encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        buf += s.recv(4096)
    head, rest = buf.split(b"\r\n\r\n", 1)
    if b" 101 " not in head.split(b"\r\n")[0]:
        raise SystemExit("handshake failed: " + head.decode("latin1")[:200])
    return s, rest


def send(s, text):
    data = text.encode("utf-8")
    mask = os.urandom(4)
    n = len(data)
    hdr = bytes([0x81])
    if n < 126:
        hdr += bytes([0x80 | n])
    elif n < 65536:
        hdr += bytes([0x80 | 126]) + struct.pack(">H", n)
    else:
        hdr += bytes([0x80 | 127]) + struct.pack(">Q", n)
    s.sendall(hdr + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))


def recv_exact(s, buf, n):
    while len(buf) < n:
        chunk = s.recv(65536)
        if not chunk:
            raise SystemExit("connection closed")
        buf += chunk
    return buf[:n], buf[n:]


def recv(s, buf):
    h, buf = recv_exact(s, buf, 2)
    ln = h[1] & 0x7F
    if ln == 126:
        e, buf = recv_exact(s, buf, 2)
        ln = struct.unpack(">H", e)[0]
    elif ln == 127:
        e, buf = recv_exact(s, buf, 8)
        ln = struct.unpack(">Q", e)[0]
    data, buf = recv_exact(s, buf, ln)
    return data.decode("utf-8", "replace"), buf


class ViewClosed(Exception):
    """the dashboard is not open (no StatCollectorView page on the debug port)"""


def view_id():
    try:
        lst = json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/list", timeout=5))
    except Exception:
        raise ViewClosed("debug port closed")
    for t in lst:
        if t.get("title", "").startswith("StatCollectorView"):
            return t["id"]
    raise ViewClosed("dashboard closed")


def evaluate(expr):
    """run JS in the dashboard page, return the result as text; ViewClosed when the dashboard is not open"""
    s, buf = connect(view_id())
    try:
        send(s, json.dumps({"id": 1, "method": "Runtime.evaluate",
                            "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}))
        while True:
            msg, buf = recv(s, buf)
            try:
                d = json.loads(msg)
            except ValueError:
                continue
            if d.get("id") == 1:
                r = d.get("result", {})
                if "exceptionDetails" in r:
                    return "EXC " + json.dumps(r["exceptionDetails"], ensure_ascii=False)[:600]
                v = r.get("result", {})
                out = v.get("value", v.get("description"))
                return out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)
    finally:
        s.close()


def main():
    expr = sys.argv[1]
    if expr.startswith("@"):
        with io.open(expr[1:], encoding="utf-8") as f:
            expr = f.read()
    try:
        out = evaluate(expr)
    except ViewClosed as e:
        print("NO_VIEW (%s)" % e)
        sys.exit(3)
    sys.stdout.buffer.write(out.encode("utf-8") + b"\n")


if __name__ == "__main__":
    main()
