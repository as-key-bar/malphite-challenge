# Malphite R Dodge Challenge

League of Legends の「マルファイトのRに対して反応してフラッシュを切る」チャレンジゲームです。

## ローカル起動

```bash
npm start
```

起動後、`http://localhost:3000/` を開きます。  
ローカルでは `data/leaderboard.json` にランキングが保存されます。

## 本番運用（Render Free + Upstash Redis で永続化）

Render の無料枠は再デプロイ時にローカルファイルが初期化されるため、ランキングデータを保持するには **Upstash Redis**（無料枠あり）の環境変数を設定してください。

1. [Upstash](https://upstash.com) で Redis データベースを作成し、**REST API** の以下2つをコピーします。
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
2. Render の Web Service の **Environment** に上記2つを追加して保存します（本リポジトリには `render.yaml` も含まれています）。
3. デプロイ後、`https://<サービス名>.onrender.com/api/health` にアクセスし、`"storage": "upstash-redis"` と表示されることを確認してください。
