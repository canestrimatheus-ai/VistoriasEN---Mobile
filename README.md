# Vistorias EN - Mobile

Aplicativo mobile do sistema de vistorias EN, feito com **Expo + React Native**.

Este repositório contém apenas o app. O painel administrativo e a API ficam no repositório Web. A stack original usa **Expo/EAS**, **Vercel** e **Supabase**.

Para implantação completa, Firebase, EAS, push e notas de adaptação para outro backend, veja [docs/IMPLEMENTACAO.md](docs/IMPLEMENTACAO.md).

## Stack

- Expo SDK 54
- React Native 0.81
- React 19
- Supabase JS
- Expo Updates
- Expo Notifications
- Expo Image Picker
- EAS Build/Update

## Estrutura

```text
App.js        aplicação principal
app.json      configuração Expo
app.config.js configuração dinâmica para google-services.json
eas.json      perfis de build e canais OTA
assets/       ícones e splash
docs/         documentação de implementação
```

## Ambiente

Requisitos:

- Node.js 20+
- npm 10+
- Expo/EAS CLI autenticado
- Android Studio ou aparelho Android físico
- Web/API já publicada

Instalação:

```bash
npm install
```

Login no EAS:

```bash
eas login
```

## Variáveis

Crie um `.env` na raiz do projeto:

```env
EXPO_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_SUA_CHAVE_PUBLICA
EXPO_PUBLIC_WEB_API_URL=https://seu-painel-web.com.br
```

Também é aceito `EXPO_PUBLIC_SUPABASE_ANON_KEY` no lugar da publishable key.

`EXPO_PUBLIC_WEB_API_URL` deve apontar para a URL pública da Web/API, sem barra no final.

Não coloque `service_role` no app. O mobile só deve usar chave pública.

## Desenvolvimento

```bash
npm start
```

Android:

```bash
npm run android
```

Web, apenas para inspeção visual:

```bash
npm run web
```

Push notification real precisa ser testado em build Android. No navegador ele não representa o comportamento final.

## Build

APK de teste:

```bash
npm run build:apk
```

AAB de produção:

```bash
npm run build:aab
```

Os perfis estão em `eas.json`:

- `preview`: APK no canal `preview`
- `production`: AAB no canal `production`

## OTA

Use OTA para mudanças de JS, layout, textos e regras que não mexem em código nativo.

```bash
eas update --channel preview --message "Mensagem da atualização"
eas update --channel production --message "Mensagem da atualização"
```

Gere um novo build quando alterar permissões, plugins Expo, Firebase, pacote Android, `app.json` ou dependências nativas.

## Firebase e push

Para push funcionar com o app fechado no Android, são necessárias duas coisas:

- `google-services.json` no build Android;
- FCM V1 service account configurada nas credenciais do EAS.

O pacote Android atual é:

```text
com.vistorias.appinterno
```

O `google-services.json` não é versionado. Para build local, coloque o arquivo na raiz do projeto. Para EAS Build, envie como variável secreta do tipo arquivo:

```bash
eas env:create preview --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
eas env:create production --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
```

Depois configure a service account FCM V1:

```bash
eas credentials -p android
```

Sem FCM V1, o app pode registrar token, mas o Expo não consegue entregar notificação remota com o app fechado.

## API esperada

O app conversa com a URL definida em `EXPO_PUBLIC_WEB_API_URL`. A API precisa manter estes endpoints:

```text
/api/ping
/api/session-profile
/api/mobile-inspections
/api/admin-inspections
/api/register-push-token
/api/submit-inspection
/api/update-profile-photo
```

O backend original é o projeto Web na Vercel. Se a API for movida para outro host, mantenha os contratos de request/response ou ajuste `App.js`.

## Supabase e outros backends

No desenho atual, o app usa Supabase para autenticação/sessão e usa a API Web para operações sensíveis.

Trocar apenas o banco do servidor é viável sem grandes mudanças no app, desde que a API continue respondendo igual.

Trocar Supabase Auth exige mexer no mobile:

- login;
- refresh de sessão;
- logout;
- headers enviados para API;
- carregamento do perfil;
- registro do push token.

Arquivos mais relevantes:

```text
App.js
app.json
app.config.js
eas.json
```

## Segurança

Não versionar:

- `.env`
- `google-services.json`
- Firebase service account
- keystores
- APK/AAB
- tokens de produção
- chaves administrativas

Se uma chave de Firebase/EAS/Supabase vazar, trate como comprometida e gere outra.

## Observações

- O app foi pensado para Android e celulares simples. Evite dependências pesadas sem necessidade.
- A galeria foi removida das fotos de vistoria; a evidência deve ser capturada pela câmera.
- Alterações de requisitos vêm da configuração carregada pela API Web.
- O push depende do usuário abrir o app ao menos uma vez para registrar o token.
- Existe documentação mais operacional em [docs/IMPLEMENTACAO.md](docs/IMPLEMENTACAO.md).
