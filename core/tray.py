"""System-tray icon + Windows notifications, with ctypes only (no extra packages).

A hidden window on its own thread owns the tray icon. Notifications are "balloons", which Windows 10/11
shows as normal toast notifications; clicking one calls on_click(tag) with the tag of the last notification.
"""
import ctypes
import ctypes.wintypes as wt
import threading

user32 = ctypes.WinDLL("user32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

WM_DESTROY, WM_CLOSE, WM_NULL, WM_COMMAND, WM_CONTEXTMENU = 0x0002, 0x0010, 0x0000, 0x0111, 0x007B
WM_USER, WM_APP = 0x0400, 0x8000
CALLBACK = WM_APP + 1
NIN_SELECT, NIN_KEYSELECT, NIN_BALLOONUSERCLICK = WM_USER, WM_USER + 1, WM_USER + 5
NIM_ADD, NIM_MODIFY, NIM_DELETE, NIM_SETVERSION = 0, 1, 2, 4
NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO, NIF_SHOWTIP = 0x1, 0x2, 0x4, 0x10, 0x80
NIIF_USER, NIIF_RESPECT_QUIET_TIME = 0x4, 0x80
MF_STRING, MF_SEPARATOR = 0x0, 0x800
TPM_RIGHTBUTTON, TPM_RETURNCMD, TPM_NONOTIFY = 0x2, 0x100, 0x80
IMAGE_ICON, LR_LOADFROMFILE, LR_DEFAULTSIZE = 1, 0x10, 0x40


class GUID(ctypes.Structure):
    _fields_ = [("Data1", wt.DWORD), ("Data2", wt.WORD), ("Data3", wt.WORD), ("Data4", ctypes.c_ubyte * 8)]


class NOTIFYICONDATAW(ctypes.Structure):
    _fields_ = [("cbSize", wt.DWORD), ("hWnd", wt.HWND), ("uID", wt.UINT), ("uFlags", wt.UINT),
                ("uCallbackMessage", wt.UINT), ("hIcon", wt.HICON), ("szTip", wt.WCHAR * 128),
                ("dwState", wt.DWORD), ("dwStateMask", wt.DWORD), ("szInfo", wt.WCHAR * 256),
                ("uVersion", wt.UINT), ("szInfoTitle", wt.WCHAR * 64), ("dwInfoFlags", wt.DWORD),
                ("guidItem", GUID), ("hBalloonIcon", wt.HICON)]


class WNDCLASSW(ctypes.Structure):
    _fields_ = [("style", wt.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                ("hInstance", wt.HINSTANCE), ("hIcon", wt.HICON), ("hCursor", wt.HANDLE), ("hbrBackground", wt.HBRUSH),
                ("lpszMenuName", wt.LPCWSTR), ("lpszClassName", wt.LPCWSTR)]


user32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.DefWindowProcW.restype = LRESULT
user32.RegisterClassW.argtypes = [ctypes.POINTER(WNDCLASSW)]
user32.RegisterClassW.restype = wt.ATOM
user32.CreateWindowExW.argtypes = [wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                   ctypes.c_int, wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID]
user32.CreateWindowExW.restype = wt.HWND
user32.LoadImageW.argtypes = [wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.LoadImageW.restype = wt.HANDLE
user32.LoadIconW.argtypes = [wt.HINSTANCE, ctypes.c_void_p]
user32.LoadIconW.restype = wt.HICON
user32.CreatePopupMenu.restype = wt.HMENU
user32.AppendMenuW.argtypes = [wt.HMENU, wt.UINT, ctypes.c_size_t, wt.LPCWSTR]
user32.TrackPopupMenu.argtypes = [wt.HMENU, wt.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.HWND, wt.LPVOID]
user32.DestroyMenu.argtypes = [wt.HMENU]
user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.SetForegroundWindow.argtypes = [wt.HWND]
user32.DestroyWindow.argtypes = [wt.HWND]
user32.RegisterWindowMessageW.argtypes = [wt.LPCWSTR]
user32.RegisterWindowMessageW.restype = wt.UINT
shell32.Shell_NotifyIconW.argtypes = [wt.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]
shell32.Shell_NotifyIconW.restype = wt.BOOL
kernel32.GetModuleHandleW.argtypes = [wt.LPCWSTR]
kernel32.GetModuleHandleW.restype = wt.HMODULE


class Tray:
    """Tray(tooltip, icon_path, menu=[(label, callback) | None], on_click=fn(), on_notification=fn(tag))"""

    def __init__(self, tooltip, icon_path, menu, on_click, on_notification):
        self.tooltip, self.icon_path, self.menu = tooltip, icon_path, menu
        self.on_click, self.on_notification = on_click, on_notification
        self.hwnd = None
        self.hicon = None
        self.last_tag = None
        self.ready = threading.Event()
        self._proc = WNDPROC(self._wndproc)  # keep a reference: ctypes callbacks must outlive the window
        self._taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")

    def start(self):
        threading.Thread(target=self._run, daemon=True, name="tray").start()
        return self.ready.wait(5)

    # ------------------------------------------------------------------ public
    def notify(self, title, text, tag=None):
        if not self.hwnd:
            return False
        self.last_tag = tag
        nid = self._nid(NIF_INFO)
        nid.szInfoTitle = (title or "")[:63]
        nid.szInfo = (text or " ")[:255]
        nid.dwInfoFlags = NIIF_USER | NIIF_RESPECT_QUIET_TIME
        nid.hBalloonIcon = self.hicon
        return bool(shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid)))

    def set_tooltip(self, text):
        self.tooltip = text
        if self.hwnd:
            nid = self._nid(NIF_TIP | NIF_SHOWTIP)
            shell32.Shell_NotifyIconW(NIM_MODIFY, ctypes.byref(nid))

    def stop(self):
        if self.hwnd:
            user32.PostMessageW(self.hwnd, WM_CLOSE, 0, 0)

    # ------------------------------------------------------------------ internals
    def _nid(self, flags):
        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd, nid.uID, nid.uFlags = self.hwnd, 1, flags
        nid.uCallbackMessage, nid.hIcon = CALLBACK, self.hicon
        nid.szTip = (self.tooltip or "")[:127]
        return nid

    def _add_icon(self):
        nid = self._nid(NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP)
        shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid))
        nid.uVersion = 4  # NOTIFYICON_VERSION_4: events arrive in LOWORD(lParam)
        shell32.Shell_NotifyIconW(NIM_SETVERSION, ctypes.byref(nid))

    def _run(self):
        hinst = kernel32.GetModuleHandleW(None)
        wc = WNDCLASSW()
        wc.lpfnWndProc, wc.hInstance, wc.lpszClassName = self._proc, hinst, "BaerTrayWindow"
        user32.RegisterClassW(ctypes.byref(wc))
        self.hwnd = user32.CreateWindowExW(0, "BaerTrayWindow", "Bär tray", 0, 0, 0, 0, 0, None, None, hinst, None)
        self.hicon = user32.LoadImageW(None, self.icon_path, IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE) if self.icon_path else None
        if not self.hicon:
            self.hicon = user32.LoadIconW(None, 32512)  # IDI_APPLICATION
        self._add_icon()
        self.ready.set()
        msg = wt.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))

    def _show_menu(self):
        hmenu = user32.CreatePopupMenu()
        for i, item in enumerate(self.menu, start=1):
            if item is None:
                user32.AppendMenuW(hmenu, MF_SEPARATOR, 0, None)
            else:
                user32.AppendMenuW(hmenu, MF_STRING, i, item[0])
        pt = wt.POINT()
        user32.GetCursorPos(ctypes.byref(pt))
        user32.SetForegroundWindow(self.hwnd)  # required, or the menu doesn't close when clicking elsewhere
        cmd = user32.TrackPopupMenu(hmenu, TPM_RIGHTBUTTON | TPM_RETURNCMD | TPM_NONOTIFY, pt.x, pt.y, 0, self.hwnd, None)
        user32.PostMessageW(self.hwnd, WM_NULL, 0, 0)
        user32.DestroyMenu(hmenu)
        if cmd and self.menu[cmd - 1]:
            threading.Thread(target=self.menu[cmd - 1][1], daemon=True).start()

    def _wndproc(self, hwnd, msg, wparam, lparam):
        try:
            if msg == CALLBACK:
                event = lparam & 0xFFFF
                if event in (NIN_SELECT, NIN_KEYSELECT):
                    threading.Thread(target=self.on_click, daemon=True).start()
                elif event == WM_CONTEXTMENU:
                    self._show_menu()
                elif event == NIN_BALLOONUSERCLICK:
                    tag = self.last_tag
                    threading.Thread(target=self.on_notification, args=(tag,), daemon=True).start()
                return 0
            if msg == self._taskbar_created:  # Explorer restarted: put the icon back
                self._add_icon()
                return 0
            if msg == WM_CLOSE:
                nid = self._nid(0)
                shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid))
                user32.DestroyWindow(hwnd)
                return 0
            if msg == WM_DESTROY:
                user32.PostQuitMessage(0)
                return 0
        except Exception as e:  # never let an exception escape into Windows
            print("tray error:", e)
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)
