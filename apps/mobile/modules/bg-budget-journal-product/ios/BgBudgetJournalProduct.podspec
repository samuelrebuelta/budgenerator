Pod::Spec.new do |s|
  s.name = 'BgBudgetJournalProduct'
  s.version = '0.1.0'
  s.summary = 'Private budget journal engine (disabled)'
  s.homepage = 'https://budgenerator.com'
  s.author = 'BudGenerator'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '6.0'
  s.static_framework = true
  s.source_files = '*.{c,h,swift}'
  s.private_header_files = 'EngineOptions.h', 'ProductStorage.h'
  s.preserve_paths = '*.inc', 'ProductStorage.modulemap'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'OTHER_SWIFT_FLAGS' => '$(inherited) -enable-experimental-feature CheckImplementationOnly -Xcc -fmodule-map-file="$(PODS_TARGET_SRCROOT)/ProductStorage.modulemap"',
    'GCC_SYMBOLS_PRIVATE_EXTERN' => 'YES',
    'GCC_C_LANGUAGE_STANDARD' => 'gnu11',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(DERIVED_FILE_DIR)/bg018-private"'
  }

  mobile = File.expand_path('../../..', __dir__)
  expo = File.realpath(File.join(mobile, 'node_modules/expo-sqlite'))
  module_input = '$(PODS_TARGET_SRCROOT)/..'
  generated = '$(DERIVED_FILE_DIR)/bg018-private'
  engine_inputs = %w[engine.lock.json vendor-vfs.patch journal_host.h proof_host.c scope.h scoped_unix.inc]
  engine_outputs = %w[sqlite3.c sqlite3.h bg018_namespace.h journal_host.h proof_host.c scope.h scoped_unix.inc]
  s.script_phase = {
    :name => 'Prepare pinned private SQLite',
    :execution_position => :before_compile,
    :input_files => ["#{module_input}/prepare-engine.cjs", "#{expo}/package.json",
                     "#{expo}/vendor/sqlite3/sqlite3.c", "#{expo}/vendor/sqlite3/sqlite3.h"] +
                    engine_inputs.map { |name| "#{module_input}/engine/#{name}" },
    :output_files => engine_outputs.map { |name| "#{generated}/#{name}" },
    :script => <<~SH
      set -eu
      "${NODE_BINARY:-node}" "$PODS_TARGET_SRCROOT/../prepare-engine.cjs" \
        "$PODS_TARGET_SRCROOT/../../.." "$DERIVED_FILE_DIR/bg018-private"
    SH
  }
end
