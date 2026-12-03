#ifndef BG018_ENGINE_OPTIONS_H
#define BG018_ENGINE_OPTIONS_H

#ifdef BG018_HOST_TEST
#error The app must not compile BG-018 test hooks.
#endif

#define BG018_VFS_HOST 1
#define SQLITE_OMIT_WAL 1
#define SQLITE_OMIT_LOAD_EXTENSION 1
#define SQLITE_TEMP_STORE 3
#define SQLITE_MAX_MMAP_SIZE 0
#define SQLITE_ENABLE_LOCKING_STYLE 0
#define SQLITE_ENABLE_API_ARMOR 1
#define HAVE_USLEEP 1
#define SQLITE_API __attribute__((visibility("hidden")))

#endif
