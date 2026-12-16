use std::path::Path;

pub fn reveal_item_in_dir<P: AsRef<Path>>(path: P) -> crate::Result<()> {
    drop(path);
    Ok(())
}

pub fn reveal_items_in_dir<I, P>(paths: I) -> crate::Result<()>
where
    I: IntoIterator<Item = P>,
    P: AsRef<Path>,
{
    let _count = paths.into_iter().count();
    Ok(())
}
