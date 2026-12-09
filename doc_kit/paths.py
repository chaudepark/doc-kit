from pathlib import Path

PKG_DIR = Path(__file__).resolve().parent
REPO_ROOT = PKG_DIR.parent
KIT_CSS_PATH = PKG_DIR / "assets" / "kit.css"
SRC_CSS_PATH = REPO_ROOT / "src" / "kit.css"
STUDIO_DIR = PKG_DIR / "studio"
