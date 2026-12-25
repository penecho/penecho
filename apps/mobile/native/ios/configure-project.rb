# Turns the Xcode project that `cap add ios` generates into the PenEcho iPad project. Safe to run on every build.
#
# Called by apps/mobile/build-mobile.js (which finds the CocoaPods gem set that holds `xcodeproj`):
#   ruby configure-project.rb '{"projectPath":"…/App.xcodeproj","team":"JZFCCTGWL5","version":"1.5.1","build":"10501",
#                               "signing":"auto|manual|unsigned","identity":"…","appProfile":"…","shareProfile":"…"}'
#
# It makes the App target iPad-only (TARGETED_DEVICE_FAMILY 2) on iPadOS 16+, adds the entitlements, the privacy
# manifest and PenEchoViewController.swift, and adds the ShareExtension target embedded in the app.
require 'json'
require 'xcodeproj'

options = JSON.parse(ARGV[0])
project = Xcodeproj::Project.open(options.fetch('projectPath'))
app = project.targets.find { |target| target.name == 'App' } or abort 'App target not found'
team = options['team'].to_s
version = options['version'].to_s
build = options['build'].to_s
signing = options['signing'].to_s

def file_in(group, path)
  group.files.find { |file| file.path == path } || group.new_file(path)
end

def in_phase?(phase, reference)
  phase.files_references.include?(reference)
end

# --- project-wide ---------------------------------------------------------------------------------------------------
project.build_configurations.each do |config|
  config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.0'
end

# --- App target ------------------------------------------------------------------------------------------------------
app_group = project.main_group['App'] or abort 'App group not found'
controller = file_in(app_group, 'PenEchoViewController.swift')
app.source_build_phase.add_file_reference(controller, true) unless in_phase?(app.source_build_phase, controller)
file_in(app_group, 'App.entitlements')
privacy = file_in(app_group, 'PrivacyInfo.xcprivacy')
app.resources_build_phase.add_file_reference(privacy, true) unless in_phase?(app.resources_build_phase, privacy)

app.build_configurations.each do |config|
  settings = config.build_settings
  settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.0'
  settings['TARGETED_DEVICE_FAMILY'] = '2'
  settings['SUPPORTS_MACCATALYST'] = 'NO'
  settings['SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD'] = 'NO'
  settings['SUPPORTS_XR_DESIGNED_FOR_IPHONE_IPAD'] = 'NO'
  settings['SWIFT_VERSION'] = '5.0'
  # The name system sheets show ("PenEcho wants to use … to sign in") comes from the bundle name.
  settings['PRODUCT_NAME'] = 'PenEcho'
  settings['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements'
  settings['MARKETING_VERSION'] = version unless version.empty?
  settings['CURRENT_PROJECT_VERSION'] = build unless build.empty?
end

# --- ShareExtension target -------------------------------------------------------------------------------------------
extension = project.targets.find { |target| target.name == 'ShareExtension' }
extension ||= project.new_target(:app_extension, 'ShareExtension', :ios, '16.0')
extension_group = project.main_group['ShareExtension'] || project.main_group.new_group('ShareExtension', 'ShareExtension')
source = file_in(extension_group, 'ShareViewController.swift')
extension.source_build_phase.add_file_reference(source, true) unless in_phase?(extension.source_build_phase, source)
file_in(extension_group, 'Info.plist')
file_in(extension_group, 'ShareExtension.entitlements')
extension_privacy = file_in(extension_group, 'PrivacyInfo.xcprivacy')
extension.resources_build_phase.add_file_reference(extension_privacy, true) unless in_phase?(extension.resources_build_phase, extension_privacy)

extension.build_configurations.each do |config|
  settings = config.build_settings
  settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'ai.penecho.mobile.share'
  settings['PRODUCT_NAME'] = '$(TARGET_NAME)'
  settings['INFOPLIST_FILE'] = 'ShareExtension/Info.plist'
  settings['GENERATE_INFOPLIST_FILE'] = 'NO'
  settings['CODE_SIGN_ENTITLEMENTS'] = 'ShareExtension/ShareExtension.entitlements'
  settings['IPHONEOS_DEPLOYMENT_TARGET'] = '16.0'
  settings['TARGETED_DEVICE_FAMILY'] = '2'
  settings['SUPPORTS_MACCATALYST'] = 'NO'
  settings['SWIFT_VERSION'] = '5.0'
  settings['SKIP_INSTALL'] = 'YES'
  settings['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  settings['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  settings['MARKETING_VERSION'] = version.empty? ? '1.0' : version
  settings['CURRENT_PROJECT_VERSION'] = build.empty? ? '1' : build
end

embed = app.copy_files_build_phases.find { |phase| phase.name == 'Embed Foundation Extensions' }
embed ||= app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
unless in_phase?(embed, extension.product_reference)
  embedded = embed.add_file_reference(extension.product_reference, true)
  embedded.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
end
app.add_dependency(extension) unless app.dependencies.any? { |dependency| dependency.target == extension }

# --- Signing ----------------------------------------------------------------------------------------------------------
{ app => options['appProfile'], extension => options['shareProfile'] }.each do |target, profile|
  target.build_configurations.each do |config|
    settings = config.build_settings
    settings['DEVELOPMENT_TEAM'] = team unless team.empty?
    if signing == 'manual'
      settings['CODE_SIGN_STYLE'] = 'Manual'
      settings['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = options['identity']
      settings['PROVISIONING_PROFILE_SPECIFIER'] = profile.to_s
    else
      settings['CODE_SIGN_STYLE'] = 'Automatic'
      settings.delete('CODE_SIGN_IDENTITY[sdk=iphoneos*]')
      settings.delete('PROVISIONING_PROFILE_SPECIFIER')
    end
  end
end

project.save
puts 'PenEcho iPad project configured'
