#![cfg_attr(windows,windows_subsystem="windows")]
#[path="../portable.rs"] mod portable;
fn main(){
    let arguments:Vec<_>=std::env::args_os().skip(1).collect();
    if arguments.len()!=1{std::process::exit(2);}
    #[cfg(windows)] {
        let result=if arguments[0]=="--launch"{portable::launch_portable()}else{portable::run_worker(std::path::Path::new(&arguments[0]))};
        if result.is_err(){std::process::exit(1);}
    }
    #[cfg(not(windows))] std::process::exit(2);
}
