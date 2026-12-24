"""Start the local panel: python server.py [--open]

--open shows the page in the default browser once the server is ready.
"""
import http.client
import json
import socket
import sys
import threading
import time
import webbrowser

HOST, PORT = "127.0.0.1", 8000
URL = f"http://{HOST}:{PORT}/"


def port_in_use():
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex((HOST, PORT)) == 0


def is_aeroclear():
    """True when this app answers on the port. It answers only after the model is loaded."""
    connection = http.client.HTTPConnection(HOST, PORT, timeout=5)
    try:
        connection.request("GET", "/api/model")
        return json.loads(connection.getresponse().read()).get("name") == "AeroClear"
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def open_when_ready():
    while not (port_in_use() and is_aeroclear()):
        time.sleep(0.3)
    webbrowser.open(URL)


def main():
    show = "--open" in sys.argv[1:]
    if port_in_use():
        if is_aeroclear():
            print(f"AeroClear is already running at {URL}")
            if show:
                webbrowser.open(URL)
            return 0
        print(f"Port {PORT} is used by another program. Close it and try again.")
        return 1
    print(f"Loading the model. The panel will be at {URL}\nKeep this window open. Press Ctrl+C to stop.",
          flush=True)
    if show:
        threading.Thread(target=open_when_ready, daemon=True).start()
    import uvicorn
    uvicorn.run("aeroclear.api:app", host=HOST, port=PORT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
