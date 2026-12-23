ALPEX - expense sheet app (runs only on this PC)

Install (easiest)
  PC:      download Alpex-Setup.exe from https://github.com/gobinath30/Alpex/releases/latest and double-click it.
           No admin rights needed. If Windows says "Windows protected your PC": More info -> Run anyway.
  Android: download Alpex.apk from the same page on the phone and open it (allow "Install unknown apps").
  iPhone:  open https://gobinath30.github.io/Alpex/ in Safari -> Share -> Add to Home Screen.
  Update = install the new file over the old one; bills stay.

Run from this folder instead (without Setup.exe)
  Double-click "Install Alpex.bat" once (installs Python + add-ons if needed, makes the Desktop icon).

Start:   double-click Alpex.vbs (or its Desktop shortcut). Address: http://127.0.0.1:8770
Data:    data\alpex.db (all bills) + data\receipts (photos; originals kept in receipts\original)
         Installed with Alpex-Setup.exe: %LOCALAPPDATA%\Alpex\data, exports in Documents\Alpex Exports
Backup:  data\backup\alpex_YYYYMMDD.db is made automatically once per day when Alpex starts
Exports: Exports\  (every PDF / Excel you export is also saved here)
Phone:   the phone app is the same Alpex in the browser; export a PDF on the phone and use
         "Import from phone" on the PC to bring those bills here.

Rules built in
- One number per bill. Settings -> Bill number:
    Automatic only      = every bill gets the next number (e.g. GS-001).
    Manual + automatic  = type the bill's own number; leave it empty for the next automatic number.
  A number is never used twice (also not the number of a deleted bill).
- The same photo / PDF added again is shown in red with the bill that already has it.
- Amount, date and currency are read from the bill where possible - always check them.
- Amounts are stored exactly (no rounding); totals are per currency. A converted total is shown only
  when you type the exchange rate for every foreign currency in the Export window.
- Delete = moved to "Show deleted" (can be restored), not removed from disk.
- Excel: the yellow From / To cells in the DASHBOARD drive all dashboard totals (SUMIFS formulas).
