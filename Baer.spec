# -*- mode: python ; coding: utf-8 -*-
# Build with:  python -m PyInstaller --noconfirm Baer.spec   (or just run build_exe.bat)

# Standard-library modules bundled so that *your own* plugins' main.py can import them
# inside Baer.exe too (when running from source with run.bat, everything is available anyway).
STDLIB_FOR_PLUGINS = [
    'imaplib', 'smtplib', 'poplib', 'email', 'email.mime.text', 'email.mime.multipart', 'email.header', 'email.utils',
    'ssl', 'http.client', 'urllib.request', 'urllib.parse', 'base64', 'hashlib', 'hmac', 'secrets', 'uuid',
    'csv', 'sqlite3', 'zipfile', 'xml.etree.ElementTree', 'html', 'html.parser', 'datetime', 'calendar', 'zoneinfo',
    'pathlib', 'glob', 'fnmatch', 'shutil', 'subprocess', 'tempfile', 'statistics', 'decimal', 'fractions',
    'dataclasses', 'collections', 'itertools', 'functools', 'textwrap', 'difflib', 'unicodedata', 'locale',
    'winreg', 'ctypes.wintypes', 'concurrent.futures', 'queue', 'socket', 'ipaddress',
]

a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=[],
    datas=[('ui', 'ui'), ('plugins', 'plugins'), ('docs', 'docs'), ('examples', 'examples')],
    hiddenimports=STDLIB_FOR_PLUGINS,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'unittest', 'pydoc_data', 'test'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='Baer',
    icon='ui/baer.ico',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
