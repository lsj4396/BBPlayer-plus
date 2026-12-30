[Setup]
AppId=lsj4396.BBPlayer.plus
AppName=BBPlayer
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}.0
AppPublisher=lsj4396
AppPublisherURL=https://github.com/lsj4396/BBPlayer-plus
DefaultDirName={localappdata}\Programs\BBPlayer-plus
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
DisableDirPage=auto
OutputDir=out
OutputBaseFilename=BBPlayer-plus-{#AppVersion}-win-x64-setup
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\BBPlayer-plus.exe
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\BBPlayer"; Filename: "{app}\BBPlayer-plus.exe"
Name: "{autodesktop}\BBPlayer"; Filename: "{app}\BBPlayer-plus.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\BBPlayer-plus.exe"; Description: "{cm:LaunchProgram,BBPlayer}"; Flags: postinstall nowait skipifsilent
