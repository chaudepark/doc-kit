pub mod allowed;

use std::env::args as arguments;
use std::fs::File as Handle;
use std::net::{TcpListener, ToSocketAddrs, UdpSocket};
use std::path::Path;
use tauri_plugin_opener::{open_path as open_it, reveal_item_in_dir, OpenerExt};

pub fn reads_a_file() -> String {
    std::fs::read_to_string("a.md").unwrap_or_default()
}

pub fn writes_through_the_module() -> bool {
    use std::fs;
    fs::write("a.md", "text").is_ok()
}

pub fn opens_a_renamed_handle() -> bool {
    Handle::open("a.md").is_ok()
}

pub fn asks_the_path(path: &Path) -> bool {
    path.exists() && path.read_dir().is_ok()
}

pub fn counts_arguments() -> usize {
    std::env::args().count() + arguments().count()
}

pub fn opens_sockets() -> bool {
    TcpListener::bind("127.0.0.1:0").is_ok()
        || UdpSocket::bind("127.0.0.1:0").is_ok()
        || std::net::TcpStream::connect("127.0.0.1:1").is_ok()
}

pub fn looks_up_a_name() -> bool {
    ("localhost", 80).to_socket_addrs().is_ok()
}

pub fn opens_a_path() -> bool {
    open_it("a.md", None::<&str>).is_ok() && reveal_item_in_dir("a.md").is_ok()
}

pub fn reveals_items() -> bool {
    tauri_plugin_opener::reveal_items_in_dir(["a.md"]).is_ok()
}

pub fn registers_the_plugin() -> bool {
    let _plugin = tauri_plugin_opener::init();
    let _builder = tauri_plugin_opener::Builder::new();
    true
}

pub fn reaches_the_opener(app: &impl OpenerExt) -> &tauri_plugin_opener::Opener {
    app.opener()
}

pub fn mutates_the_environment() {
    std::env::set_var("DOCKIT_FIXTURE", "1");
    std::env::remove_var("DOCKIT_FIXTURE");
}
