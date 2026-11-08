r"""Bundled third-party programs (``vendor/``, fetched by scripts/fetch-vendor.ps1).

Layout (docs/06_BUILD_AND_PACKAGING.md §1):
    installed app:  <resources>/engine/engine.exe  and  <resources>/vendor/{libreoffice,tesseract}
    development:    <repo>/engine/...              and  <repo>/vendor/{libreoffice,tesseract}
``PDFFORGE_VENDOR_DIR`` overrides the location (tests, portable setups).

The Lite installer ships without them (D-046): they are added later, from a component file or a
download, into ``%LOCALAPPDATA%\PDFForge\components\<name>`` (``PDFFORGE_COMPONENTS_DIR``
overrides). A bundled copy always wins.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from protocol import EngineError, ErrorCode


def vendor_root() -> Path:
    override = os.environ.get("PDFFORGE_VENDOR_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent.parent / "vendor"
    return Path(__file__).resolve().parents[2] / "vendor"


STAMP = ".pdfforge-vendor"


def components_root() -> Path:
    """Where the Lite installer's add-on components go (one folder per component)."""
    override = os.environ.get("PDFFORGE_COMPONENTS_DIR")
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(base) / "PDFForge" / "components"


def component_dir(name: str) -> Path:
    """The bundled copy of a component if there is one, else the added one."""
    bundled = vendor_root() / name
    if (bundled / STAMP).is_file() or bundled.is_dir():
        return bundled
    return components_root() / name


def soffice_path() -> Path:
    """LibreOffice's console launcher (waits for the conversion and forwards its output)."""
    return component_dir("libreoffice") / "program" / "soffice.com"


def tesseract_path() -> Path:
    return component_dir("tesseract") / "tesseract.exe"


def bundled_tessdata() -> Path:
    return component_dir("tesseract") / "tessdata"


def require(path: Path, component: str) -> Path:
    """``path`` if the component is installed, else a clear UNSUPPORTED error."""
    if not path.is_file():
        raise EngineError(
            ErrorCode.UNSUPPORTED,
            f"{component} is not installed. Add it in Settings → Components "
            "(a one-time download or a component file).",
        )
    return path
