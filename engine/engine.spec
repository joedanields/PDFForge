# PyInstaller spec for the PDFForge engine (docs/06_BUILD_AND_PACKAGING.md §4).
# onedir (faster start than onefile); the whole dist/engine folder ships as a Tauri resource.
# console=True is required: the engine talks JSON lines over stdin/stdout. The app launches it
# with CREATE_NO_WINDOW, so no console window appears.

from pathlib import Path

ENGINE_DIR = Path(SPECPATH)

# PDF -> PDF/A replaces the 12 standard PDF fonts with embedded Liberation fonts (SIL OFL). They
# travel inside the engine so PDF/A also works in the Lite edition, without LibreOffice (D-046).
LIBERATION = sorted(
    (ENGINE_DIR.parent / "vendor" / "libreoffice" / "share" / "fonts" / "truetype").glob(
        "Liberation[SM]*-*.ttf"
    )
)
LIBERATION = [f for f in LIBERATION if "Narrow" not in f.name]
if len(LIBERATION) != 12:
    raise SystemExit("vendor/libreoffice fonts missing: run scripts/fetch-vendor.ps1 first")

a = Analysis(
    [str(ENGINE_DIR / "main.py")],
    pathex=[str(ENGINE_DIR)],
    binaries=[],
    datas=[(str(f), "fonts") for f in LIBERATION],
    # Tools are imported through tools/__init__.py; listed explicitly so a refactor there
    # cannot silently drop one from the frozen build. worker.py is the job-process entry point.
    hiddenimports=[
        "worker",
        "tools.compare",
        "tools.debug",
        "tools.edit",
        "tools.editor",
        "tools.forms",
        "tools.from_pdf",
        "tools.ocr",
        "tools.office",
        "tools.optimize",
        "tools.organize",
        "tools.pdf_office",
        "tools.pdfa",
        "tools.redact",
        "tools.security",
        "tools.to_pdf",
        "tools.workflow",
    ],
    hookspath=[],
    runtime_hooks=[],
    excludes=[
        "tkinter",
        "unittest",
        "pydoc",
        "pytest",
        "IPython",
        "matplotlib",
        "numpy.tests",
    ],
    noarchive=False,
    optimize=1,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="engine",
    debug=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=True,
    icon=str(ENGINE_DIR.parent / "app" / "src-tauri" / "icons" / "icon.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="engine",
)
