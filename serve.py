"""Static dev server that disables caching, so edits show up on reload.

Usage: python3 serve.py [port] [--lan]   (default port 8765)

By default only this computer can connect. --lan also accepts connections from other
devices on the local network (a phone on the same Wi-Fi, say) and prints the address
to open there. It serves this whole folder, so use it on networks you trust.
"""
import errno
import http.server
import socket
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def lan_address():
    """This computer's address on the local network, or None if it has none."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("10.255.255.255", 1))  # UDP: picks the outgoing interface, sends nothing
        return probe.getsockname()[0]
    except OSError:
        return None
    finally:
        probe.close()


arguments = sys.argv[1:]
lan = "--lan" in arguments
arguments = [argument for argument in arguments if argument != "--lan"]
port = int(arguments[0]) if arguments else 8765
host = "0.0.0.0" if lan else "127.0.0.1"
try:
    server = http.server.ThreadingHTTPServer((host, port), NoCache)
except OSError as e:
    if e.errno != errno.EADDRINUSE:
        raise
    sys.exit(
        f"Port {port} is already in use (maybe another copy of this server is running).\n"
        f"Open http://localhost:{port} if it is, or pick another port: python3 serve.py {port + 1}"
        + (" --lan" if lan else "")
    )

print(f"Serving on http://localhost:{port}  (Ctrl+C to stop)", flush=True)
if lan:
    address = lan_address()
    if address:
        print(f"On other devices on this network: http://{address}:{port}", flush=True)
    else:
        print("Listening on all interfaces, but no local network address was found.", flush=True)
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
