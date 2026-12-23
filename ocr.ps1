# Windows built-in OCR (offline). Image or PDF (first 3 pages rendered) -> text lines on stdout
param($p)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$M = [System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$opT = ($M | ? { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$actT = ($M | ? { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function W($op, $t) { $k = $opT.MakeGenericMethod($t).Invoke($null, @($op)); $k.Wait() | Out-Null; $k.Result }
function WA($op) { $k = $actT.Invoke($null, @($op)); $k.Wait() | Out-Null }
$eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
function O($stream) {
  $d = W ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $b = W ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $script:pg++
  (W ($eng.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])).Lines | % {   # page|top|bottom|left|text  (row matching in Python)
    $r = $_.Words | % { $_.BoundingRect }
    '{0}|{1:0}|{2:0}|{3:0}|{4}' -f $script:pg, ($r | % { $_.Y } | Measure -Min).Minimum, ($r | % { $_.Y + $_.Height } | Measure -Max).Maximum, ($r | % { $_.X } | Measure -Min).Minimum, $_.Text
  }
}
$script:pg = 0
$f = W ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
if ($p -like '*.pdf') {
  $doc = W ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($f)) ([Windows.Data.Pdf.PdfDocument])
  for ($i = 0; $i -lt [Math]::Min($doc.PageCount, 3); $i++) {
    $ms = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $o = New-Object Windows.Data.Pdf.PdfPageRenderOptions; $o.DestinationWidth = 1800
    WA ($doc.GetPage($i).RenderToStreamAsync($ms, $o)); O $ms
  }
} else { O (W ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])) }
