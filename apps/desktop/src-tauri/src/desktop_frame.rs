//! Only the shell of the invoking main window. Keep the OS caption until
//! the frontend has mounted, including when startup or navigation fails.
use tauri::WebviewWindow;

fn environment() -> &'static str {
    let channel = if cfg!(feature = "product-https") {
        option_env!("YHC_PRODUCT_ENVIRONMENT")
    } else {
        option_env!("YHC_LOOPBACK_ENVIRONMENT")
    };
    match channel {
        Some("local") if !cfg!(feature = "product-https") => "local",
        Some("staging") => "staging",
        _ => "",
    }
}

#[tauri::command]
pub async fn desktop_frame(window: WebviewWindow, action: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" || !cfg!(windows) || cfg!(feature = "acceptance-debug") {
        return Err("FRAME_UNAVAILABLE".into());
    }
    apply(&window, &action).map_err(|_| "FRAME_UNAVAILABLE".to_owned())
}

/// Longest wait for the first page. After it the window appears as it is, with the OS caption.
#[cfg(windows)]
const FIRST_PAGE: std::time::Duration = std::time::Duration::from_secs(8);

/// The window opens with its first page drawn: no empty window, and no change of the caption or
/// the name in front of the user. The page takes the brand from the script at its first draw.
#[cfg(windows)]
pub(crate) fn hide_until_drawn<'a, M: tauri::Manager<tauri::Wry>>(
    builder: tauri::WebviewWindowBuilder<'a, tauri::Wry, M>,
    brand: &serde_json::Value,
) -> tauri::WebviewWindowBuilder<'a, tauri::Wry, M> {
    builder
        .visible(false)
        .background_color(tauri::window::Color(255, 255, 255, 255))
        .initialization_script(format!("window.__YHC_START_BRAND__={brand};"))
}

#[cfg(windows)]
pub(crate) fn show_in_time(window: WebviewWindow) {
    let _ = std::thread::Builder::new().name("first-page".into()).spawn(move || {
        std::thread::sleep(FIRST_PAGE);
        if !window.is_visible().unwrap_or(true) {
            let _ = window.show();
        }
    });
}

fn apply(window: &WebviewWindow, action: &str) -> tauri::Result<serde_json::Value> {
    let maximized = window.is_maximized()?;
    match action {
        "install" => {
            if window.is_decorated()? {
                window.set_decorations(false)?;
            }
        }
        "show" => window.show()?,
        "native" => window.set_decorations(true)?,
        "drag" => window.start_dragging()?,
        "minimize" => window.minimize()?,
        "toggle" if !window.is_fullscreen()? && window.is_resizable()? => {
            if maximized {
                window.unmaximize()?;
            } else {
                window.maximize()?;
            }
        }
        "state" => {}
        _ => return Ok(serde_json::Value::Null),
    }
    Ok(serde_json::json!({
        "enabled": action != "native",
        "maximized": if action == "toggle" { window.is_maximized()? } else { maximized },
        "env": environment(),
        "version": env!("CARGO_PKG_VERSION")
    }))
}
