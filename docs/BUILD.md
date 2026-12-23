# 建置與測試

在專案根目錄使用 .NET 10 SDK 執行 `dotnet publish src -c Release -o .\release`。

src/Program.cs 負責 WinForms 與 WebView2 宿主、開檔及另存。src/ui/engine.js 負責圖集、姿勢與繪圖。src/ui/app.js 管理時間軸和編輯操作。src/AgentCommand.cs 與 src/ui/agent.js 負責 AI 使用的指令，沿用介面的修改與繪圖函式。介面嵌入程式組件中。

src/ui/project.js 解析 Spine 3.8.99 的部分專案欄位，將選取的骨架轉成編輯器使用的 JSON。主程式負責解壓縮及讀取專案目錄下的原圖。解壓後上限 64 MiB，每組骨架的原圖檔案合計上限 96 MiB。

執行 `SpineEditor.exe --check` 可測試範例載入、旋轉修改、暫存目錄寫檔與重新開檔。結束代碼 0 代表通過。測試略過原生檔案選擇視窗。

介面測試需要 Node.js 及本機 Chrome。先執行 `npm ci --prefix checks`，再執行 `node checks/test.cjs`。AI 指令的測試是 `node checks/agent.cjs`，預設使用 release 內的程式，也可在後面指定其他 SpineEditor.exe。範例圖形與動畫的來源在 checks/sample.cjs。

本機有 sample/Symbols 測試素材時，執行 `node checks/project.cjs` 驗證兩份專案的骨架切換、貼圖、動畫、另存和錯誤處理。可在專案根目錄執行 `release\SpineEditor.exe --check sample\Symbols\Symbols.spine` 檢查桌面程式能否載入骨架和貼圖。測試素材不隨程式打包。

[JSON 格式](https://en.esotericsoftware.com/spine-json-format) 與 [Atlas 格式](https://en.esotericsoftware.com/spine-atlas-format)。
