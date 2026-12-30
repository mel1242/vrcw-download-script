# VRChatアイテムID一覧

- 更新日: 2026-12-24
- 状態: **一部のみ**。ログインなしで見られる公開情報から確認できたIDだけを載せています。全件の一覧は、ログインが必要な[公式API](#全件を返すapi)だけが返します。
- 所持品ごとに付く個人用のID（`inv_`）は載せません。

## 確認できたID

| 名前 | 種類 | テンプレートID | 本体のID | 確認元 |
| --- | --- | --- | --- | --- |
| Frosty Ski Goggles + All Aboard Sticker | 未確認 | `invt_616b68bc-59b7-43cc-94cb-2c05d2305775` | ステッカー画像: `file_28ea37dd-c917-4482-a08e-ce043f73d9fb` | A |
| A Hot Cup of Generosity | 未確認 | `invt_aee7eecb-69c4-48f1-a6d9-0c76fac88db3` | 不明 | A |
| Cozy Lodge | コスメ（ポータル） | `invt_7839a7a2-644e-4e6e-bdee-b745650c14be` | 不明 | A |
| Classic Warp Tunnel | コスメ（ロード画面） | `invt_e5398be4-2ef9-4fcc-849c-1e9dc771664a` | `aab_a8130296-6789-4e03-9ca3-c85486fca950` | B |
| October Open Beta Content Drop | バンドル（開封できない不具合あり） | `invt_08e50f24-8807-4ec2-a0f9-9e008371280b` | なし | C |
| Multiple Companion Cube | アイテム | 不明 | `prop_3a4a5f57-5c2a-4c47-a0e9-17fb243ec8b5` | D |

## 名前が分からないID

| ID | 分かっていること | 確認元 |
| --- | --- | --- |
| `invt_1f11aa73-8f05-4d50-a1a8-c59074d03ce2` | 実在するテンプレートとして、仕様書のテストが使用 | E |
| `prop_49fec698-f0cb-475c-9bc3-8f24e1bcc4eb` | テスト用アカウントが所持するアイテム | E |
| `invt_022f4c96-c803-46bc-87da-5ec650af4994` | VRChatが「見つからない」（404）と返す。削除済みの可能性 | B、D |

次のIDは仕様書の記入例です。実在するかは確認できていません。

- `invt_b80ce14b-038b-4f56-b970-d232771d62e3`
- `prop_829ba6f6-b837-49d9-b9a9-056b82103b58`
- `invd_ee3a8f7f-1454-4748-a935-99bf9865f33d`

## 確認元

| 記号 | 出典 |
| --- | --- |
| A | VRChat公式の公開設定 <https://api.vrchat.cloud/api/1/config>（Hype Trainの報酬） |
| B | VRChat公式フォーラムに投稿されたログ（[48677](https://ask.vrchat.com/t/48677)、[48117](https://ask.vrchat.com/t/48117)） |
| C | [VRCX](https://github.com/vrcx-team/VRCX)と[VRCM](https://github.com/vrcm-team/VRCM)のソースコード |
| D | VRChat公式のフィードバック掲示板（[Companion Cube](https://feedback.vrchat.com/open-beta/p/1896-multiple-companion-cube-can-cause-items-to-stop-spawning)、[404の報告](https://feedback.vrchat.com/bug-reports/p/subject-vrchat-crashing-log-analysis-and-patterns-crashing)）。Companion Cubeの名前とIDの対応は、報告の内容から判断 |
| E | 有志によるAPI仕様書 [vrchatapi/specification](https://github.com/vrchatapi/specification) |

## IDの種類

| 先頭 | 意味 |
| --- | --- |
| `invt_` | アイテムのテンプレート。全員に共通で、種類を問わず付く |
| `prop_` | アイテム（小物・コンパニオン）の本体 |
| `avp_` | アクセサリーの本体 |
| `aab_` | コスメ（ドローン・ポータル・ワープ・ロード画面）と絵文字エフェクトの本体 |
| `file_` | 絵文字・ステッカーの画像 |
| `invd_` | 配布（ドロップ） |
| `prod_` | ストアの商品 |

## 全件を返すAPI

どれもログインが必要です。先頭に `https://vrchat.com/api/1` を付けます。

| API | 返す内容 |
| --- | --- |
| `/cosmetics/index/{種類}` | 公開済みのコスメ全件（未所持も含む）。種類は `droneskin`、`iconFrame`、`nameplateEffect`、`portalskin`、`profileBackground`、`profileEffect`、`warpeffect` |
| `/inventory` | 自分の所持品 |
| `/inventory/global` | 全員に配られているアイテム |
| `/inventory/drops` | 配布の一覧と、その中身のテンプレートID |
| `/economy/store/shelves?storeId={ストアID}&hydrateListings=true` | 公式ストアの商品。ストアIDは `esto_00000000-0000-0000-0000-` に `000000000000`、`000000000001`、`000000000002` を付けたもの |
| `/listing/{prod_ID}?hydrate=true` | 商品1件の内容。`hydratedProducts[].inventoryItemTemplateId` がアイテムのテンプレートID。販売終了（`active: false`）や現在棚にない商品（アクセサリーの常設コレクションなど）も答える。商品IDは公式Wikiの `List of Shop listings` と各棚のテンプレート（`Template:VRChatStoreListings/…`、`Template:Shop/Accessories/Permanent Collection` など）に書かれている。`tools/wiki-listings.cjs` がそれらを読み込んで `vrcwDownloader.user.js` の `SHOP_LISTINGS` を書き換える |
| `/props/{prop_ID}` | 販売なしで配られたアイテム（キャンプファイヤー、Bigscreen Beyond 2e: VRChat Edition など）の名前・作者名・パッケージ。`releaseStatus` が private でも 200。スクリプトは `KNOWN_PROPS` の28件を名前の一部でここに問い合わせる。`props?authorId=…` や `props?search=…` では探せない |
| `/users/{usr_ID}` | アカウントの表示名（作者名がないアイテムの作者を調べるのに使う） |
| `/inventory/template/{invt_ID}` | テンプレート1件の名前・種類・本体のID・作成者 |
