cmake_minimum_required(VERSION 3.18)
project(bg018_budget_journal_product LANGUAGES C)

set(MODULE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/..")
set(MOBILE_DIR "${MODULE_DIR}/../..")
set(EXPO_SQLITE "${MOBILE_DIR}/node_modules/expo-sqlite")
set(DERIVED "${CMAKE_CURRENT_BINARY_DIR}/bg018-private")
find_program(NODE_EXECUTABLE node REQUIRED)

set(ENGINE_INPUTS
  "${MODULE_DIR}/prepare-engine.cjs"
  "${MODULE_DIR}/engine/engine.lock.json"
  "${MODULE_DIR}/engine/vendor-vfs.patch"
  "${MODULE_DIR}/engine/journal_host.h"
  "${MODULE_DIR}/engine/proof_host.c"
  "${MODULE_DIR}/engine/scope.h"
  "${MODULE_DIR}/engine/scoped_unix.inc"
  "${EXPO_SQLITE}/package.json"
  "${EXPO_SQLITE}/vendor/sqlite3/sqlite3.c"
  "${EXPO_SQLITE}/vendor/sqlite3/sqlite3.h")
set(OUTPUTS)
foreach(name sqlite3.c sqlite3.h bg018_namespace.h journal_host.h proof_host.c scope.h scoped_unix.inc)
  list(APPEND OUTPUTS "${DERIVED}/${name}")
endforeach()
add_custom_command(OUTPUT ${OUTPUTS}
  COMMAND "${NODE_EXECUTABLE}" "${MODULE_DIR}/prepare-engine.cjs" "${MOBILE_DIR}" "${DERIVED}"
  DEPENDS ${ENGINE_INPUTS}
  VERBATIM)
add_custom_target(bg018_prepare DEPENDS ${OUTPUTS})

# This local source target is independent of Expo SQLite's stock (possibly precompiled) AAR.
add_library(bg018_budget_journal_product SHARED
  "${MODULE_DIR}/ios/PrivateSQLite.c" "${MODULE_DIR}/ios/PrivateJournal.c" ProductStorageJni.c)
add_dependencies(bg018_budget_journal_product bg018_prepare)
target_include_directories(bg018_budget_journal_product PRIVATE "${DERIVED}" "${MODULE_DIR}/ios")
set_target_properties(bg018_budget_journal_product PROPERTIES C_STANDARD 11 C_VISIBILITY_PRESET hidden)
target_link_options(bg018_budget_journal_product PRIVATE "LINKER:--no-undefined")
foreach(operation open read begin stage commit rollback close)
  target_link_options(bg018_budget_journal_product PRIVATE "LINKER:--undefined=bg018_${operation}")
endforeach()
target_link_libraries(bg018_budget_journal_product PRIVATE m)
