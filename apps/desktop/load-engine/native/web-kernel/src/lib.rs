//! The browser hands its request over in this module's own memory. Everything
//! else is exported by `coupled-kernel` itself.
pub use coupled_kernel::*;

#[unsafe(no_mangle)]
pub extern "C" fn web_kernel_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// # Safety
/// `ptr` and `len` must come from one `web_kernel_alloc` call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn web_kernel_release(ptr: *mut u8, len: usize) {
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}
