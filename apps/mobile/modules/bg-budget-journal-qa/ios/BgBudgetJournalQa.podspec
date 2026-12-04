Pod::Spec.new do |s|
  s.name = 'BgBudgetJournalQa'
  s.version = '0.1.0'
  s.summary = 'Local synthetic budget journal QA'
  s.homepage = 'https://budgenerator.com'
  s.author = 'BudGenerator'
  s.license = { :type => 'Proprietary' }
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.swift_version = '6.0'
  s.static_framework = true
  s.source_files = '*.swift'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
