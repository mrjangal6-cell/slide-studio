# Slide Studio setup
1. GitHub: create a PRIVATE repository, then "Add file > Upload files" and upload these files.
2. Canva: turn on multi-factor authentication. In the Developer Portal create an app, turn on Canva MCP, and copy the client ID and secret.
3. Gemini: create a free API key in Google AI Studio.
4. Repository Settings > Secrets and variables > Codespaces. Add: ADMIN_PASSWORD (choose a strong one), GEMINI_API_KEY, CANVA_CLIENT_ID, CANVA_CLIENT_SECRET.
5. Code > Codespaces > Create codespace. In the terminal type: npm start
6. Copy the printed "Canva redirect URL" into your Canva app's Redirect URLs.
7. Open the printed web address. Username: anything. Password: your ADMIN_PASSWORD. Click "Connect Canva".

Never put keys or passwords in the files. Keep port 3000 private.
Check AI slides before using them. Do not paste student names or marks: free AI services may use what you send.
