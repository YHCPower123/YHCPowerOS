// Reused narrow filesystem guard from existing local archive implementation 6d7f958.
use std::{fs,path::Path};
use crate::portable::{no_link,no_link_chain};
/// Own-directory I/O only. Existing ancestors are checked before mkdir; on
/// Windows their handles deny rename/delete until the guarded operation ends.
pub(crate) struct DirectoryGuard {
    #[cfg(windows)]
    _handles: Vec<fs::File>,
    #[cfg(windows)]
    _marker: fs::File,
}
impl DirectoryGuard {
    #[cfg(windows)]
    fn open_directory(path:&Path,sharing:u32)->Result<fs::File,String>{
        use std::os::windows::fs::{OpenOptionsExt,MetadataExt};
        let file=fs::OpenOptions::new().read(true).share_mode(sharing)
            .custom_flags(0x02200000).open(path).map_err(|_|"PORTABLE_DIRECTORY_UNAVAILABLE")?;
        let metadata=file.metadata().map_err(|_|"PORTABLE_DIRECTORY_UNAVAILABLE")?;
        if !metadata.is_dir()||metadata.file_attributes()&0x400!=0{return Err("PORTABLE_REPARSE_REFUSED".into());}
        no_link(path)?;Ok(file)
    }
    #[cfg(windows)]
    fn finish(path:&Path,strict:Vec<fs::File>)->Result<Self,String>{
        use std::os::windows::fs::OpenOptionsExt;
        // Holding an undeletable child prevents in-place junction conversion.
        // Acquire the chain without WRITE sharing first; only then permit child
        // atomic publication. DELETE_ON_CLOSE removes our own marker by handle.
        let marker=fs::OpenOptions::new().create_new(true).read(true).write(true)
            .access_mode(0xc0010000).share_mode(1).custom_flags(0x04000000)
            .open(path.join(format!(".yhc-directory-guard-{}",uuid::Uuid::new_v4())))
            .map_err(|_|"PORTABLE_DIRECTORY_UNAVAILABLE")?;
        let mut handles=Vec::new();
        for ancestor in path.ancestors().collect::<Vec<_>>().into_iter().rev(){
            handles.push(Self::open_directory(ancestor,3)?);
        }
        no_link_chain(path)?;drop(strict);Ok(Self{_handles:handles,_marker:marker})
    }
    pub(crate) fn ensure(path: &Path) -> Result<Self, String> {
        if !path.is_absolute(){return Err("PORTABLE_PATH_INVALID".into());}
        let mut missing=Vec::new();let mut current=path;
        let existing=loop{match fs::symlink_metadata(current){
            Ok(_)=>break current,
            Err(error)if error.kind()==std::io::ErrorKind::NotFound=>{missing.push(current.to_path_buf());current=current.parent().ok_or("PORTABLE_PATH_UNAVAILABLE")?;},
            Err(_)=>return Err("PORTABLE_DIRECTORY_UNAVAILABLE".into()),
        }};
        #[cfg(windows)]let mut strict=Vec::new();
        for ancestor in existing.ancestors().collect::<Vec<_>>().into_iter().rev(){
            #[cfg(windows)]strict.push(Self::open_directory(ancestor,1)?);
            #[cfg(not(windows))]if !no_link(ancestor)?.is_dir(){return Err("PORTABLE_DIRECTORY_UNAVAILABLE".into());}
        }
        for next in missing.into_iter().rev(){
            match fs::create_dir(&next){Ok(())=>{},Err(error)if error.kind()==std::io::ErrorKind::AlreadyExists=>{},Err(_)=>return Err("PORTABLE_DIRECTORY_UNAVAILABLE".into())}
            #[cfg(windows)]strict.push(Self::open_directory(&next,1)?);
            #[cfg(not(windows))]if !no_link(&next)?.is_dir(){return Err("PORTABLE_DIRECTORY_UNAVAILABLE".into());}
        }
        #[cfg(windows)]{Self::finish(path,strict)}
        #[cfg(not(windows))]{Ok(Self{})}
    }
    pub(crate) fn lock(path: &Path) -> Result<Self, String> {
        if !path.is_absolute(){return Err("PORTABLE_PATH_INVALID".into());}
        #[cfg(windows)]let mut strict=Vec::new();
        for ancestor in path.ancestors().collect::<Vec<_>>().into_iter().rev(){
            #[cfg(windows)]strict.push(Self::open_directory(ancestor,1)?);
            #[cfg(not(windows))]if !no_link(ancestor)?.is_dir(){return Err("PORTABLE_DIRECTORY_UNAVAILABLE".into());}
        }
        #[cfg(windows)]{Self::finish(path,strict)}
        #[cfg(not(windows))]{Ok(Self{})}
    }
}
