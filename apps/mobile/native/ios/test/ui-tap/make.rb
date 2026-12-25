# Generates Taps.xcodeproj (a host app + a UI test bundle) next to this file. Run by run.sh when the project is missing.
require 'xcodeproj'
here = File.expand_path(__dir__)
project = Xcodeproj::Project.new(File.join(here, 'Taps.xcodeproj'))
host = project.new_target(:application, 'Host', :ios, '17.0')
tests = project.new_target(:ui_test_bundle, 'Taps', :ios, '17.0')
host_group = project.main_group.new_group('Host', 'Host')
host.source_build_phase.add_file_reference(host_group.new_file('AppDelegate.swift'))
tests_group = project.main_group.new_group('Taps', 'Taps')
tests.source_build_phase.add_file_reference(tests_group.new_file('Taps.swift'))
tests.add_dependency(host)
[host, tests].each do |target|
  target.build_configurations.each do |config|
    config.build_settings['SWIFT_VERSION'] = '5.0'
    config.build_settings['CODE_SIGNING_ALLOWED'] = 'YES'
    config.build_settings['CODE_SIGN_IDENTITY'] = '-'
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'YES'
    config.build_settings['TARGETED_DEVICE_FAMILY'] = '2'
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = target.name == 'Host' ? 'ai.penecho.uitap.host' : 'ai.penecho.uitap.taps'
  end
end
tests.build_configurations.each { |config| config.build_settings['TEST_TARGET_NAME'] = 'Host' }
host.build_configurations.each do |config|
  config.build_settings['INFOPLIST_KEY_UILaunchScreen_Generation'] = 'YES'
end
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(host)
scheme.add_test_target(tests)
scheme.save_as(File.join(here, 'Taps.xcodeproj'), 'Taps', true)
project.save
