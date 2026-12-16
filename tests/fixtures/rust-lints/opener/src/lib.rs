mod open;
mod reveal_item_in_dir;

pub use open::{open_path, open_url};
pub use reveal_item_in_dir::{reveal_item_in_dir, reveal_items_in_dir};

pub type Result<T> = std::result::Result<T, ()>;

pub struct Opener;

pub trait OpenerExt {
    fn opener(&self) -> &Opener;
}

pub struct Builder;

impl Builder {
    #[must_use]
    pub fn new() -> Self {
        Self
    }
}

impl Default for Builder {
    fn default() -> Self {
        Self::new()
    }
}

#[must_use]
pub fn init() -> Opener {
    Opener
}
