' Alpex launcher: starts the local Alpex server (hidden) if not running, then opens it as an app window.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:8770/"

Function Running()
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP")
  http.setTimeouts 500, 500, 500, 500
  http.Open "GET", url & "api/state", False
  http.Send
  Running = (Err.Number = 0 And http.Status = 200)
End Function

If Not Running() Then
  py = "pythonw"
  pf = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Alpex\python_path.txt"   ' written by "Install Alpex.bat"
  If fso.FileExists(pf) Then
    p = Trim(fso.OpenTextFile(pf).ReadLine)
    If fso.FileExists(p) Then py = """" & p & """"
  End If
  On Error Resume Next
  sh.Run py & " """ & base & "\alpex.py""", 0, False
  On Error GoTo 0
  For i = 1 To 60
    WScript.Sleep 250
    If Running() Then Exit For
  Next
  If Not Running() Then
    MsgBox "Alpex could not start." & vbCrLf & vbCrLf & "Double-click ""Install Alpex.bat"" in the Alpex folder once, then try again.", vbExclamation, "Alpex"
    WScript.Quit
  End If
End If

chrome = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe"
edge = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe"
If fso.FileExists(chrome) Then
  sh.Run """" & chrome & """ --app=" & url & " --window-size=1400,900", 1, False
ElseIf fso.FileExists(edge) Then
  sh.Run """" & edge & """ --app=" & url & " --window-size=1400,900", 1, False
Else
  sh.Run url, 1, False
End If
