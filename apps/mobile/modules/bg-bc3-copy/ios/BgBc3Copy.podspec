require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name             = 'BgBc3Copy'
  s.version          = package['version']
  s.summary          = 'Internal BC3 document copy for BudGenerator'
  s.homepage         = 'https://budgenerator.com'
  s.author           = 'BudGenerator'
  s.license          = { :type => 'Proprietary' }
  s.source           = { :path => '.' }
  s.platform         = :ios, '16.4'
  s.swift_version    = '6.0'
  s.static_framework = true
  s.source_files     = '*.swift'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
