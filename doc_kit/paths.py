"""Where doc-kit's files are: the package's own assets, and the checkout around it when there is one."""

from pathlib import Path

PKG_DIR = Path(__file__).resolve().parent
REPO_ROOT = PKG_DIR.parent  # the repository in a checkout; site-packages when installed
KIT_CSS_PATH = PKG_DIR / "assets" / "kit.css"
SRC_CSS_PATH = REPO_ROOT / "src" / "kit.css"  # the design source: a checkout only
STUDIO_DIR = PKG_DIR / "studio"
