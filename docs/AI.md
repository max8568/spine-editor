# 給 AI 使用的指令

每個指令都在背景執行，不會跳出視窗。結果是一個 JSON 物件，印在標準輸出（UTF-8）。成功時 `ok` 是 `true`，結束代碼 0；失敗時 `ok` 是 `false`，原因在 `error`，結束代碼 1，不會寫出檔案。

在 PowerShell 要接管線才會等它跑完並取得輸出：`.\SpineEditor.exe info a.json | Out-String`。

## 建議順序

1. `info` 看骨骼與動畫名稱，再用 `info --anim` 看關鍵幀。
2. `edit` 把修改寫到新檔。
3. `render` 輸出圖片，打開圖片檢查動作。不對就回到第 2 步。

## info

```
SpineEditor.exe info <素材> [--anim <動畫>] [--skeleton <骨架>] [--atlas <圖集>]
```

不加 `--anim` 會列出骨骼、插槽、皮膚和動畫。加了就只列出該動畫的關鍵幀。

`.spine` 有多組骨架時，名稱列在 `skeletons`。三個指令都用 `--skeleton` 指定要處理哪一組，沒指定時使用結果中 `skeleton` 那一組。

## edit

```
SpineEditor.exe edit <素材> <修改清單.json> --out <新檔.json> [--skeleton <骨架>] [--atlas <圖集>] [--force]
```

修改清單是 JSON 陣列，依序套用。任何一筆有錯就全部不寫入。

```json
[
  { "op": "set", "animation": "wave", "bone": "hand.R", "time": 0.5, "rotation": 75 },
  { "op": "set", "animation": "wave", "bone": "hand.R", "time": 0.8, "x": 70, "curve": "stepped" },
  { "op": "remove", "animation": "wave", "bone": "hand.R", "time": 0.25, "track": "rotate" },
  { "op": "create", "animation": "idle" },
  { "op": "setup", "bone": "head", "rotation": 10 }
]
```

- `set` 新增或修改關鍵幀。可用 `x`、`y`、`rotation`、`scaleX`、`scaleY`，沒寫的數值維持該時間原本的姿勢。`curve` 可用 `linear` 或 `stepped`。
- `remove` 移除關鍵幀。`track` 是 `translate`、`rotate` 或 `scale`。
- `create` 新增空白動畫。
- `setup` 修改初始姿勢，會影響所有動畫。

數值是相對父骨骼的姿勢，也就是編輯器右側顯示的數字，不是檔案裡存的差值。`info` 列出的也是同一種數值，可以直接拿來改。

第一個關鍵幀之前，骨骼會停在初始姿勢，時間到了才跳過去。要平順開始，請在 0 秒也放一個關鍵幀。

新增或移除關鍵幀時，前一段貝茲曲線會改成線性。

## render

```
SpineEditor.exe render <素材> --out <圖.png> [--anim <動畫>] [--time 0,0.25,0.5] [--bones] [--size 400] [--skin <皮膚>] [--skeleton <骨架>] [--atlas <圖集>] [--force]
```

多個時間點會排成一張圖，由左到右、由上到下，左上角標示秒數。所有格子的位置和比例相同，可以直接比較動作。

- 不加 `--anim` 輸出初始姿勢。加了 `--anim` 但沒有 `--time`，會平均取 8 個時間點。
- `--bones` 畫出骨骼和名稱，用來確認要改哪一根。
- `--size` 是每格最長邊的像素，64 到 2048。

## 檔案

- 不會寫回素材本身。`--out` 的檔案已存在時會停止，加 `--force` 才覆寫。
- 圖集會自動找同名的 `.atlas`。新檔取名為 `<原名>-edited.json` 並放在同一個資料夾也找得到，其他檔名請加 `--atlas`。用到的圖集路徑列在結果的 `atlas`。
- 由 `.spine` 存出的 JSON 請放在專案所在資料夾，否則找不到原圖。

## 預覽限制

`notes` 列出這份素材無法準確預覽的部分，例如 IK、約束和網格變形。有列出時，圖片可能與遊戲中不同，請告知使用者到引擎確認。
