"""Alpex.exe (installed by Alpex-Setup.exe): starts Alpex if it is not running yet and opens it as an app window.
Data:    %LOCALAPPDATA%\\Alpex\\data   (stays when Alpex is updated or uninstalled)
Exports: Documents\\Alpex Exports"""
import os, subprocess, sys, threading, urllib.request, webbrowser

HOME = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "Alpex")
os.environ.setdefault("ALPEX_DATA", os.path.join(HOME, "data"))
os.environ.setdefault("ALPEX_EXPORTS", os.path.join(os.path.expanduser("~"), "Documents", "Alpex Exports"))
URL = f"http://127.0.0.1:{os.environ.get('ALPEX_PORT', '8770')}/"


def running():
    try: return urllib.request.urlopen(URL + "api/state", timeout=1).status == 200
    except Exception: return False


def open_window():
    for exe in (os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
                os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
                os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
                os.path.expandvars(r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
                os.path.expandvars(r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe")):
        if os.path.isfile(exe):
            subprocess.Popen([exe, "--app=" + URL, "--window-size=1400,900"]); return
    webbrowser.open(URL)


if __name__ == "__main__":
    if running():                     # already running: just show the window
        open_window(); sys.exit(0)
    import alpex
    if "--no-window" not in sys.argv: threading.Timer(1.5, open_window).start()
    alpex.main()                      # keeps running in the background (no console window)
