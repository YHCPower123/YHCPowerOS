// Current Windows user protection, with an explicit purpose/account context.
#[cfg(windows)]
pub(crate) fn seal(bytes:&[u8],protect:bool,entropy_bytes:&[u8])->Result<Vec<u8>,String>{
 use std::ffi::c_void;
 #[repr(C)] struct Blob{size:u32,data:*mut u8}
 #[link(name="crypt32")] unsafe extern "system"{fn CryptProtectData(input:*const Blob,description:*const u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;fn CryptUnprotectData(input:*const Blob,description:*mut *mut u16,entropy:*const Blob,reserved:*mut c_void,prompt:*mut c_void,flags:u32,output:*mut Blob)->i32;}
 #[link(name="kernel32")] unsafe extern "system"{fn LocalFree(memory:*mut c_void)->*mut c_void;}
 let input=Blob{size:bytes.len().try_into().map_err(|_|"PROTECTED_DATA_INVALID")?,data:bytes.as_ptr() as *mut u8};let entropy=Blob{size:entropy_bytes.len() as u32,data:entropy_bytes.as_ptr() as *mut u8};let mut output=Blob{size:0,data:std::ptr::null_mut()};
 // SAFETY: bounded live input/entropy slices and correctly laid out Blob outputs;
 // DPAPI allocates output with LocalAlloc; it is copied and always LocalFree'd.
 let result=unsafe{if protect{CryptProtectData(&input,std::ptr::null(),&entropy,std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)}else{CryptUnprotectData(&input,std::ptr::null_mut(),&entropy,std::ptr::null_mut(),std::ptr::null_mut(),1,&mut output)}};
 if result==0{return Err("PROTECTED_DATA_INVALID".into());}
 let decoded=unsafe{std::slice::from_raw_parts(output.data,output.size as usize).to_vec()};unsafe{LocalFree(output.data as *mut c_void)};Ok(decoded)
}
#[cfg(not(windows))] pub(crate) fn seal(_bytes:&[u8],_protect:bool,_entropy:&[u8])->Result<Vec<u8>,String>{Err("PROTECTED_DATA_WINDOWS_REQUIRED".into())}
