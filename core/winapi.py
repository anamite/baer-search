"""Win32 helpers: hotkey parsing, keyboard injection, clipboard, window focus/placement.
Moved unchanged from the original app.py (plus clipboard_has_image)."""
import ctypes
import ctypes.wintypes as wt
import os
import time

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

user32.OpenClipboard.argtypes = [wt.HWND]
user32.GetClipboardData.argtypes = [wt.UINT]
user32.GetClipboardData.restype = wt.HANDLE
user32.SetClipboardData.argtypes = [wt.UINT, wt.HANDLE]
user32.SetClipboardData.restype = wt.HANDLE
user32.GetForegroundWindow.restype = wt.HWND
user32.SetForegroundWindow.argtypes = [wt.HWND]
user32.FindWindowW.restype = wt.HWND
user32.FindWindowW.argtypes = [wt.LPCWSTR, wt.LPCWSTR]
user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
user32.MonitorFromPoint.argtypes = [wt.POINT, wt.DWORD]
user32.MonitorFromPoint.restype = wt.HANDLE
user32.GetMonitorInfoW.argtypes = [wt.HANDLE, ctypes.c_void_p]
user32.SetWindowPos.argtypes = [wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
user32.IsWindow.argtypes = [wt.HWND]
user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
WNDENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
user32.EnumWindows.argtypes = [WNDENUMPROC, wt.LPARAM]
kernel32.GlobalAlloc.argtypes = [wt.UINT, ctypes.c_size_t]
kernel32.GlobalAlloc.restype = wt.HGLOBAL
kernel32.GlobalLock.argtypes = [wt.HGLOBAL]
kernel32.GlobalLock.restype = ctypes.c_void_p
kernel32.GlobalUnlock.argtypes = [wt.HGLOBAL]

CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
WM_HOTKEY = 0x0312
MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN, MOD_NOREPEAT = 0x1, 0x2, 0x4, 0x8, 0x4000
VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN = 0x11, 0x12, 0x10, 0x5B, 0x5C
KEYEVENTF_KEYUP = 0x2
HWND_TOPMOST = -1
SWP_NOSIZE, SWP_NOACTIVATE = 0x0001, 0x0010

VK_NAMES = {"space": 0x20, "enter": 0x0D, "tab": 0x09, "esc": 0x1B, "insert": 0x2D,
            "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22,
            "`": 0xC0, ";": 0xBA, "/": 0xBF, ".": 0xBE, ",": 0xBC, "'": 0xDE}


def parse_hotkey(s):
    mods, vk = MOD_NOREPEAT, None
    for part in s.lower().replace(" ", "").split("+"):
        if part in ("ctrl", "control"): mods |= MOD_CONTROL
        elif part == "alt": mods |= MOD_ALT
        elif part == "shift": mods |= MOD_SHIFT
        elif part in ("win", "super"): mods |= MOD_WIN
        elif part in VK_NAMES: vk = VK_NAMES[part]
        elif len(part) == 1 and part.isalnum(): vk = ord(part.upper())
        elif part.startswith("f") and part[1:].isdigit(): vk = 0x6F + int(part[1:])
        else: raise ValueError(f"Unknown key '{part}'")
    if vk is None:
        raise ValueError("Hotkey needs a non-modifier key")
    return mods, vk


def key(vk, up=False):
    user32.keybd_event(vk, 0, KEYEVENTF_KEYUP if up else 0, 0)


def wait_modifiers_released(timeout=1.5):
    end = time.time() + timeout
    while time.time() < end:
        if not any(user32.GetAsyncKeyState(k) & 0x8000 for k in (VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN)):
            return
        time.sleep(0.02)


def send_combo(vk):
    key(VK_CONTROL); key(vk); key(vk, True); key(VK_CONTROL, True)


def _open_clipboard():
    for _ in range(20):
        if user32.OpenClipboard(None):
            return True
        time.sleep(0.025)
    return False


def get_clipboard():
    if not _open_clipboard():
        return None
    try:
        h = user32.GetClipboardData(CF_UNICODETEXT)
        if not h:
            return None
        p = kernel32.GlobalLock(h)
        try:
            return ctypes.wstring_at(p)
        finally:
            kernel32.GlobalUnlock(h)
    finally:
        user32.CloseClipboard()


def set_clipboard(text):
    if not _open_clipboard():
        return False
    try:
        user32.EmptyClipboard()
        if text is None:
            return True
        data = ctypes.create_unicode_buffer(text)
        size = ctypes.sizeof(data)
        h = kernel32.GlobalAlloc(GMEM_MOVEABLE, size)
        p = kernel32.GlobalLock(h)
        ctypes.memmove(p, data, size)
        kernel32.GlobalUnlock(h)
        user32.SetClipboardData(CF_UNICODETEXT, h)
        return True
    finally:
        user32.CloseClipboard()


def force_foreground(hwnd):
    if not hwnd:
        return
    fg = user32.GetForegroundWindow()
    cur = kernel32.GetCurrentThreadId()
    fg_thread = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    if fg_thread and fg_thread != cur:
        user32.AttachThreadInput(cur, fg_thread, True)
    user32.ShowWindow(hwnd, 5)  # SW_SHOW
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if fg_thread and fg_thread != cur:
        user32.AttachThreadInput(cur, fg_thread, False)


class MONITORINFO(ctypes.Structure):
    _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD)]


def popup_position(hwnd, center=False):
    """Physical-pixel top-left on the monitor under the mouse: centred in its work area (center=True)
    or next to the mouse, always clamped so the whole window stays visible."""
    pt = wt.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    mi = MONITORINFO(cbSize=ctypes.sizeof(MONITORINFO))
    user32.GetMonitorInfoW(user32.MonitorFromPoint(pt, 2), ctypes.byref(mi))
    r = wt.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    pw, ph = r.right - r.left, r.bottom - r.top
    wa = mi.rcWork
    if center:
        return wa.left + (wa.right - wa.left - pw) // 2, wa.top + max(8, (wa.bottom - wa.top - ph) // 2)
    x = min(max(pt.x + 12, wa.left + 8), wa.right - pw - 8)
    y = min(max(pt.y + 16, wa.top + 8), wa.bottom - ph - 8)
    return x, y


def find_own_window(title):
    """Top-level window with this title that belongs to *this* process
    (FindWindowW alone can match e.g. an Explorer window showing a folder named 'Quill')."""
    pid, found = os.getpid(), []

    def cb(hwnd, _):
        p = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid:
            buf = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, buf, 256)
            if buf.value == title:
                found.append(hwnd)
                return False
        return True

    user32.EnumWindows(WNDENUMPROC(cb), 0)
    return found[0] if found else None


CF_DIB = 8
user32.IsClipboardFormatAvailable.argtypes = [wt.UINT]


def clipboard_has_image():
    return bool(user32.IsClipboardFormatAvailable(CF_DIB))


# ----------------------------------------------------------------------------- clipboard images
kernel32.GlobalSize.argtypes = [wt.HGLOBAL]
kernel32.GlobalSize.restype = ctypes.c_size_t
user32.RegisterClipboardFormatW.argtypes = [wt.LPCWSTR]
user32.RegisterClipboardFormatW.restype = wt.UINT


def dib_to_bmp(dib):
    """A CF_DIB clipboard blob plus a BITMAPFILEHEADER = a .bmp file (browsers can decode it)."""
    bi_size = int.from_bytes(dib[0:4], "little")
    bit_count = int.from_bytes(dib[14:16], "little")
    compression = int.from_bytes(dib[16:20], "little")
    clr_used = int.from_bytes(dib[32:36], "little") if bi_size >= 36 else 0
    masks = 12 if compression == 3 and bi_size == 40 else 0  # BI_BITFIELDS
    table = (clr_used or (1 << bit_count)) * 4 if bit_count <= 8 else clr_used * 4
    offset = 14 + bi_size + masks + table
    return b"BM" + (14 + len(dib)).to_bytes(4, "little") + b"\0\0\0\0" + offset.to_bytes(4, "little") + dib


def get_clipboard_image():
    """(mime, bytes) of the clipboard image, preferring the PNG format screenshots put there."""
    png = user32.RegisterClipboardFormatW("PNG")
    if not _open_clipboard():
        return None
    try:
        for fmt, mime in ((png, "image/png"), (CF_DIB, "image/bmp")):
            if not user32.IsClipboardFormatAvailable(fmt):
                continue
            h = user32.GetClipboardData(fmt)
            if not h:
                continue
            size = kernel32.GlobalSize(h)
            p = kernel32.GlobalLock(h)
            if not p:
                continue
            try:
                data = ctypes.string_at(p, size)
            finally:
                kernel32.GlobalUnlock(h)
            return mime, (data if mime == "image/png" else dib_to_bmp(data))
        return None
    finally:
        user32.CloseClipboard()


# ----------------------------------------------------------------------------- clipboard history helpers
CF_HDROP = 15
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
shell32.DragQueryFileW.argtypes = [wt.HANDLE, wt.UINT, wt.LPWSTR, wt.UINT]
shell32.DragQueryFileW.restype = wt.UINT
user32.GetClipboardOwner.restype = wt.HWND
kernel32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
kernel32.OpenProcess.restype = wt.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
kernel32.CloseHandle.argtypes = [wt.HANDLE]


def clipboard_format(name):
    return user32.RegisterClipboardFormatW(name)


def has_format(fmt):
    return bool(user32.IsClipboardFormatAvailable(fmt))


def _read_handle(h):
    size = kernel32.GlobalSize(h)
    p = kernel32.GlobalLock(h)
    if not p:
        return None
    try:
        return ctypes.string_at(p, size)
    finally:
        kernel32.GlobalUnlock(h)


def read_clipboard(formats):
    """{fmt: bytes} for those of `formats` the clipboard has (one open/close)."""
    out = {}
    if not _open_clipboard():
        return None
    try:
        for fmt in formats:
            if user32.IsClipboardFormatAvailable(fmt):
                h = user32.GetClipboardData(fmt)
                if h:
                    data = _read_handle(h)
                    if data is not None:
                        out[fmt] = data
        return out
    finally:
        user32.CloseClipboard()


def clipboard_files():
    """Paths of files copied in Explorer (CF_HDROP), or []."""
    if not user32.IsClipboardFormatAvailable(CF_HDROP) or not _open_clipboard():
        return []
    try:
        h = user32.GetClipboardData(CF_HDROP)
        if not h:
            return []
        n = shell32.DragQueryFileW(h, 0xFFFFFFFF, None, 0)
        out = []
        for i in range(min(n, 500)):
            ln = shell32.DragQueryFileW(h, i, None, 0)
            buf = ctypes.create_unicode_buffer(ln + 1)
            shell32.DragQueryFileW(h, i, buf, ln + 1)
            out.append(buf.value)
        return out
    finally:
        user32.CloseClipboard()


def _global(data):
    h = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
    p = kernel32.GlobalLock(h)
    ctypes.memmove(p, data, len(data))
    kernel32.GlobalUnlock(h)
    return h


def write_clipboard(items):
    """Replace the clipboard with several formats at once: {fmt: bytes}; for CF_UNICODETEXT a str is fine too."""
    if not _open_clipboard():
        return False
    try:
        user32.EmptyClipboard()
        for fmt, data in items.items():
            if fmt == CF_UNICODETEXT and isinstance(data, str):
                data = (data + "\0").encode("utf-16-le")
            user32.SetClipboardData(fmt, _global(data))
        return True
    finally:
        user32.CloseClipboard()


def files_to_hdrop(paths):
    """A DROPFILES blob (wide paths) for CF_HDROP: header of 20 bytes, then the null-separated list."""
    header = (20).to_bytes(4, "little") + b"\0" * 8 + b"\0" * 4 + (1).to_bytes(4, "little")  # pFiles, pt, fNC, fWide
    return header + "".join(p + "\0" for p in paths).encode("utf-16-le") + b"\0\0"


def clipboard_owner_exe():
    """File name of the process that owns the clipboard (e.g. 'OUTLOOK.EXE'), or ''."""
    hwnd = user32.GetClipboardOwner()
    if not hwnd:
        return ""
    pid = wt.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    h = kernel32.OpenProcess(0x1000, False, pid.value)   # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(520)
        n = wt.DWORD(520)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
            return os.path.basename(buf.value)
        return ""
    finally:
        kernel32.CloseHandle(h)
