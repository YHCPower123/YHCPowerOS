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

fn apply(window: &WebviewWindow, action: &str) -> tauri::Result<serde_json::Value> {
    let maximized = window.is_maximized()?;
    match action {
        "install" => {
            if window.is_decorated()? {
                window.set_decorations(false)?;
            }
        }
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
