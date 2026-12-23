#![cfg_attr(
    all(windows, any(feature = "product-https", not(debug_assertions))),
    windows_subsystem = "windows"
)]

fn main() {
    yhcpower_desktop_rebuild_lib::run();
}
