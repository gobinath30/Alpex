; Alpex-Setup.exe - built online by GitHub (.github/workflows/build.yml). Per-user install: no admin rights needed.
; Bills stay in %LOCALAPPDATA%\Alpex\data, also after an update or uninstall.
#define AppVer GetEnv("ALPEX_VERSION")
#if AppVer == ""
  #define AppVer "1.0"
#endif

[Setup]
AppId={{6F3C1B2E-8A41-4C3D-9E2B-5A1E40000001}
AppName=Alpex
AppVersion={#AppVer}
AppPublisher=Alpex
DefaultDirName={localappdata}\Programs\Alpex
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=Output
OutputBaseFilename=Alpex-Setup
SetupIconFile=static\alpex.ico
UninstallDisplayIcon={app}\Alpex.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=no

[Files]
Source: "dist\Alpex\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{userdesktop}\Alpex"; Filename: "{app}\Alpex.exe"
Name: "{userprograms}\Alpex"; Filename: "{app}\Alpex.exe"

[Run]
Filename: "{app}\Alpex.exe"; Description: "Open Alpex now"; Flags: nowait postinstall

[Code]
// stop a running Alpex before its files are replaced / removed
procedure StopAlpex();
var R: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM Alpex.exe', '', SW_HIDE, ewWaitUntilTerminated, R);
  Sleep(800);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopAlpex(); Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopAlpex();
end;
