/* Built inside the vendored Unix VFS; no external unixFile casts/pointers. */
#include "scope.h"
#include <stdatomic.h>

typedef struct {
  unixFile file;
  const exsqlite3_io_methods *base;
  int side, dirsync;
} Bg018UnixFile;

static int bg018Open(exsqlite3_vfs *, const char *, exsqlite3_file *, int, int *);

static int bg018PrivateVfs(exsqlite3_vfs *v){ return v->xOpen==bg018Open; }

static Bg018Scope *bg018Scope(Bg018UnixFile *f){
  return (Bg018Scope *)f->file.pVfs;
}

static const char *bg018Name(const char *path){
  if( !path ) return 0;
  if( strcmp(path, BG018_VIRTUAL)==0 ) return BG018_MAIN;
  if( strcmp(path, BG018_VIRTUAL "-journal")==0 ) return BG018_JOURNAL;
  return 0;
}

static int bg018Moved(unixFile *file, int *moved){
  if( file->pVfs->xOpen!=bg018Open ) return 0;
  *moved = !bg018_live((Bg018Scope *)file->pVfs);
  return 1;
}

static int bg018Io(Bg018UnixFile *f, int mutate){
  Bg018Scope *s = bg018Scope(f);
  struct stat st;
  if( !bg018_live(s) ) return 0;
  if( (!mutate || s->authorized) && osFstat(f->file.h, &st)==0
      && bg018_matches(f->side ? &s->side : &s->main, &st) ) return 1;
  bg018_fail(s, BG018_STALE);
  return 0;
}

static int bg018Close(exsqlite3_file *id){
  return ((Bg018UnixFile *)id)->base->xClose(id);
}
static int bg018Read(exsqlite3_file *id, void *b, int n, sqlite3_int64 at){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  return bg018Io(f, 0) ? f->base->xRead(id,b,n,at) : SQLITE_IOERR_READ;
}
static int bg018Write(exsqlite3_file *id, const void *b, int n, sqlite3_int64 at){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  Bg018Scope *s = bg018Scope(f);
  BG018_HOOK(s, f->side ? BG018_BEFORE_JOURNAL_WRITE : BG018_BEFORE_MAIN_WRITE);
  if( !bg018Io(f, 1) ) return SQLITE_IOERR_WRITE;
  BG018_COUNT(s, writes);
  return f->base->xWrite(id,b,n,at);
}
static int bg018Truncate(exsqlite3_file *id, sqlite3_int64 size){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  if( !bg018Io(f, 1) ) return SQLITE_IOERR_TRUNCATE;
  BG018_COUNT(bg018Scope(f), writes);
  return f->base->xTruncate(id,size);
}
static int bg018DirectorySync(Bg018Scope *s){
  if( !bg018_live(s) || full_fsync(s->root_fd,0,0)!=0 ){
    bg018_fail(s, BG018_SQL);
    return SQLITE_IOERR_DIR_FSYNC;
  }
  BG018_COUNT(s, dir_syncs);
  return SQLITE_OK;
}
static int bg018Sync(exsqlite3_file *id, int flags){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  if( !bg018Io(f, 1) ) return SQLITE_IOERR_FSYNC;
  int rc = f->base->xSync(id,flags); /* UNIXFILE_DIRSYNC is never set. */
  if( rc==SQLITE_OK && f->dirsync ){
    rc = bg018DirectorySync(bg018Scope(f));
    if( rc==SQLITE_OK ) f->dirsync = 0;
  }
  return rc;
}
static int bg018Size(exsqlite3_file *id, sqlite3_int64 *size){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  return bg018Io(f, 0) ? f->base->xFileSize(id,size) : SQLITE_IOERR_FSTAT;
}
static int bg018Lock(exsqlite3_file *id, int kind){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  return bg018Io(f, 0) ? f->base->xLock(id,kind) : SQLITE_IOERR_LOCK;
}
static int bg018Unlock(exsqlite3_file *id, int kind){
  return ((Bg018UnixFile *)id)->base->xUnlock(id,kind);
}
static int bg018Check(exsqlite3_file *id, int *held){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  return bg018Io(f, 0) ? f->base->xCheckReservedLock(id,held) : SQLITE_IOERR_CHECKRESERVEDLOCK;
}
static int bg018Control(exsqlite3_file *id, int op, void *data){
  Bg018UnixFile *f = (Bg018UnixFile *)id;
  if( op==BG018_FCNTL_PROOF && !f->side && data ){
    struct stat st;
    if( osFstat(f->file.h,&st)!=0 ) return SQLITE_IOERR_FSTAT;
    *(Bg018FileProof *)data = bg018_proof(&st);
    return SQLITE_OK;
  }
  if( op==SQLITE_FCNTL_HAS_MOVED ){
    *(int *)data = !bg018Io(f, 0);
    return SQLITE_OK;
  }
  return SQLITE_NOTFOUND; /* no mmap, raw file controls, alternate journaling, etc. */
}
static int bg018Sector(exsqlite3_file *id){
  return ((Bg018UnixFile *)id)->base->xSectorSize(id);
}
static int bg018Characteristics(exsqlite3_file *id){
  UNUSED_PARAMETER(id);
  return 0; /* conservative; no atomic/no-lock shortcuts */
}

static const exsqlite3_io_methods bg018Methods = {
  .iVersion = 1,
  .xClose = bg018Close, .xRead = bg018Read, .xWrite = bg018Write,
  .xTruncate = bg018Truncate, .xSync = bg018Sync, .xFileSize = bg018Size,
  .xLock = bg018Lock, .xUnlock = bg018Unlock, .xCheckReservedLock = bg018Check,
  .xFileControl = bg018Control, .xSectorSize = bg018Sector, .xDeviceCharacteristics = bg018Characteristics,
};

static int bg018Open(exsqlite3_vfs *v, const char *path, exsqlite3_file *out, int flags, int *actual){
  Bg018Scope *s = (Bg018Scope *)v;
  Bg018UnixFile *f = (Bg018UnixFile *)out;
  const char *name = bg018Name(path);
  const int type = flags & 0x0fff00;
  const int side = type==SQLITE_OPEN_MAIN_JOURNAL;
  memset(f,0,sizeof(*f));
  if( !s->owner || (!side && (!s->opening || s->main_consumed)) ) return SQLITE_CANTOPEN;
  if( !name || !(flags&SQLITE_OPEN_READWRITE) || (flags&SQLITE_OPEN_DELETEONCLOSE)
      || (side ? strcmp(name,BG018_JOURNAL)!=0 || !s->authorized
               : type!=SQLITE_OPEN_MAIN_DB || strcmp(name,BG018_MAIN)!=0 || (flags&SQLITE_OPEN_CREATE)) ){
    bg018_fail(s, BG018_OPEN);
    return SQLITE_CANTOPEN;
  }
  if( !side ) s->main_consumed = 1;
  if( !bg018_live(s) ) return SQLITE_CANTOPEN;
  int create = side && !s->owns_journal && (flags&SQLITE_OPEN_CREATE);
  if( side && !s->owns_journal && !create ) return SQLITE_CANTOPEN;
  int fd;
  if( !side ) BG018_HOOK(s, BG018_BEFORE_FD);
  do{
    fd = openat(s->root_fd,name,O_RDWR|O_CLOEXEC|O_NOFOLLOW|O_NONBLOCK|
                (create ? O_CREAT|O_EXCL : 0),0600);
  }while( fd<0 && errno==EINTR );
  struct stat st;
  int inspected = fd>=SQLITE_MINIMUM_FILE_DESCRIPTOR && osFstat(fd,&st)==0;
#ifdef BG018_HOST_TEST
  if( inspected && !side ) s->observation.observed = bg018_proof(&st);
#endif
  if( !inspected || !bg018_private_file(&st)
      || (!create && !bg018_matches(side ? &s->side : &s->main,&st)) ){
    if( fd>=0 ) robust_close(0,fd,__LINE__);
    bg018_fail(s, fd<0 ? BG018_OPEN : BG018_FD);
    return SQLITE_CANTOPEN;
  }
#ifdef __APPLE__
  struct statfs fs;
  if( fstatfs(fd,&fs)!=0 || strcmp(fs.f_fstypename,"msdos")==0
      || strcmp(fs.f_fstypename,"exfat")==0 ){
    robust_close(0,fd,__LINE__);
    bg018_fail(s, BG018_OPEN);
    return SQLITE_CANTOPEN;
  }
#endif
  /* Do not enter unixOpen's flag-setting path. fsFlags remain zero, so
  ** findInodeInfo cannot write the Apple empty-file sentinel. */
  if( create ){
    s->owns_journal = 1;
    s->side = bg018_proof(&st);
  }
  if( !bg018_live(s) ){
    robust_close(0,fd,__LINE__);
    return SQLITE_CANTOPEN;
  }
  if( !side ){
    f->file.pPreallocatedUnused = exsqlite3_malloc64(sizeof(UnixUnusedFd));
    if( !f->file.pPreallocatedUnused ){
      robust_close(0,fd,__LINE__);
      return SQLITE_NOMEM_BKPT;
    }
    f->file.pPreallocatedUnused->fd = fd;
    f->file.pPreallocatedUnused->flags = SQLITE_OPEN_READWRITE;
  }
  const int rc = fillInUnixFile(v,fd,out,path,side ? UNIXFILE_NOLOCK : 0);
  if( rc!=SQLITE_OK ){
    exsqlite3_free(f->file.pPreallocatedUnused);
    return rc;
  }
  f->side = side;
  f->dirsync = create;
  f->base = out->pMethods;
  out->pMethods = &bg018Methods;
  if( actual ) *actual = flags;
  return SQLITE_OK;
}

static int bg018Access(exsqlite3_vfs *v, const char *path, int flags, int *exists){
  Bg018Scope *s = (Bg018Scope *)v;
  const char *name = bg018Name(path);
  if( !name || (flags!=SQLITE_ACCESS_EXISTS && flags!=SQLITE_ACCESS_READWRITE) || !bg018_live(s) )
    return SQLITE_IOERR_ACCESS;
  *exists = strcmp(name,BG018_MAIN)==0 || s->owns_journal;
  return SQLITE_OK;
}
static int bg018Delete(exsqlite3_vfs *v, const char *path, int syncDir){
  Bg018Scope *s = (Bg018Scope *)v;
  const char *name = bg018Name(path);
  UNUSED_PARAMETER(syncDir);
  BG018_HOOK(s, BG018_BEFORE_DELETE);
  if( !name || strcmp(name,BG018_JOURNAL)!=0 || !s->authorized || !bg018_live(s) )
    return SQLITE_IOERR_DELETE;
  if( !s->owns_journal ) return SQLITE_IOERR_DELETE_NOENT;
  if( unlinkat(s->root_fd,BG018_JOURNAL,0)!=0 ){
    bg018_fail(s, BG018_STALE);
    return SQLITE_IOERR_DELETE;
  }
  s->owns_journal = 0;
  return bg018DirectorySync(s);
}
static int bg018Full(exsqlite3_vfs *v, const char *path, int n, char *out){
  const char *name = bg018Name(path);
  if( !name && path && strcmp(path,BG018_MAIN)==0 ) name = BG018_MAIN;
  if( !name || !bg018_live((Bg018Scope *)v) ) return SQLITE_CANTOPEN;
  const char *fixed = strcmp(name,BG018_MAIN)==0 ? BG018_VIRTUAL : BG018_VIRTUAL "-journal";
  if( n<=(int)strlen(fixed) ) return SQLITE_CANTOPEN;
  memcpy(out,fixed,strlen(fixed)+1);
  return SQLITE_OK;
}

int bg018_vfs_init(Bg018Scope *s){
  static _Atomic unsigned next = 0;
  exsqlite3_vfs *base = exsqlite3_vfs_find("unix");
  if( !base ) return SQLITE_CANTOPEN;
  unsigned id = atomic_fetch_add(&next,1);
  snprintf(s->vfs_name,sizeof(s->vfs_name),"bg018-journal-%u",id);
  s->vfs = *base;
  s->vfs.zName = s->vfs_name;
  s->vfs.szOsFile = sizeof(Bg018UnixFile);
  s->vfs.pNext = 0;
  s->vfs.xOpen = bg018Open;
  s->vfs.xAccess = bg018Access;
  s->vfs.xDelete = bg018Delete;
  s->vfs.xFullPathname = bg018Full;
  s->vfs.xSetSystemCall = 0;
  s->vfs.xGetSystemCall = 0;
  s->vfs.xNextSystemCall = 0;
  return SQLITE_OK; /* The owner passes this private pointer straight into openDatabaseImpl. */
}
