use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;

fn main() {
    let manifest = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let catalog_dir = manifest
        .join("..")
        .join("..")
        .join("packages")
        .join("cli")
        .join("i18n");
    println!("cargo:rerun-if-changed={}", catalog_dir.display());
    let mut catalogs: Vec<(String, PathBuf)> = fs::read_dir(&catalog_dir)
        .expect("packages/cli/i18n holds the catalogs")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter_map(|path| {
            let lang = path
                .file_name()?
                .to_str()?
                .strip_suffix(".json")?
                .to_owned();
            Some((lang, path))
        })
        .collect();
    catalogs.sort();
    let mut table = String::from("pub(crate) const CATALOG_SOURCES: &[(&str, &str)] = &[\n");
    for (lang, path) in &catalogs {
        println!("cargo:rerun-if-changed={}", path.display());
        let path = fs::canonicalize(path).expect("catalog path");
        writeln!(
            table,
            "    ({lang:?}, include_str!({:?})),",
            path.display().to_string()
        )
        .expect("write to a String");
    }
    table.push_str("];\n");
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR")).join("catalogs.rs");
    fs::write(out, table).expect("write the catalog table");
}
