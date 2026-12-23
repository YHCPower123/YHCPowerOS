use std::ffi::OsString;

pub(crate) fn explicit_stdio(args: &[OsString]) -> bool {
    args.len() == 1 && args[0] == "--local-mcp-stdio"
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn ordinary_launch_does_not_enable_mcp() { assert!(!explicit_stdio(&[])); }
    #[test] fn normal_explicit_launch_enables_only_stdio() { assert!(explicit_stdio(&[OsString::from("--local-mcp-stdio")])); }
    #[test] fn extra_or_duplicate_flags_are_not_authorized() {
        assert!(!explicit_stdio(&["--local-mcp-stdio".into(), "--local-mcp-stdio".into()]));
        assert!(!explicit_stdio(&["--local-mcp-stdio".into(), "--project=other".into()]));
    }
    #[test] fn partial_flags_are_not_authorized() { assert!(!explicit_stdio(&["--local-mcp-stdio=1".into()])); }
}
