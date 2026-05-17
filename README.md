# Vistorias EN - Mobile

Aplicativo mobile Expo/React Native do sistema de vistorias EN.

Este repositório contém somente o app mobile. O painel Web/API fica em outro repositório.

Para a equipe de T.I. implementar em outro servidor, leia primeiro:

```text
docs/IMPLEMENTACAO.md
```

Ele explica o passo a passo do app, Firebase, EAS, API, variáveis e o que muda se a empresa usar outro banco ou outra hospedagem.

O projeto foi feito para trabalhar com **Expo/EAS**, **Vercel** e **Supabase**:

- Expo/EAS gera o aplicativo Android e publica atualizações OTA.
- Vercel hospeda o painel Web e as APIs.
- Supabase cuida de login, banco de dados, storage/realtime e sessão.

Também é possível adaptar para outro banco ou outro servidor, mas nesse caso a API usada pelo app precisa continuar oferecendo os mesmos endpoints.

## O que este repositório contém

- App Expo em React Native.
- Telas de login, início, agendamentos, autocheck/vistorias e envio de evidências.
- Configuração EAS para gerar APK de teste e AAB de produção.
- Assets do aplicativo em `/assets`.
- Exemplos de variáveis em `.env.example`.

## O que não deve ser enviado para o Git

- `.env` real.
- `google-services.json`.
- `GoogleService-Info.plist`.
- Chave Firebase Admin SDK.
- APK, AAB, builds, logs e pastas geradas.
- Qualquer senha, token, chave privada ou service role.

## Requisitos na máquina

Instale antes de começar:

1. Node.js 20 ou superior.
2. npm 10 ou superior.
3. Git.
4. Conta Expo/EAS.
5. Android Studio, se for testar em emulador.
6. Um celular Android físico, se for testar push de verdade.

Para instalar o EAS CLI:

```bash
npm install -g eas-cli
```

Para entrar na conta Expo:

```bash
eas login
```

## Configuração do Supabase

O app precisa conversar com o mesmo Supabase usado pelo painel Web.

No Supabase, pegue:

- Project URL.
- Publishable key ou anon key.

Não use `service_role` no app mobile. Essa chave é somente para servidor.

Crie um arquivo `.env` na raiz do projeto mobile:

```env
EXPO_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_SUA_CHAVE_PUBLICA
EXPO_PUBLIC_WEB_API_URL=https://seu-painel-web.com.br
```

Se o seu Supabase ainda usa anon key:

```env
EXPO_PUBLIC_SUPABASE_ANON_KEY=sua_anon_key
```

Use uma ou outra. Não precisa colocar as duas.

## Configuração da URL da Web/API

`EXPO_PUBLIC_WEB_API_URL` deve apontar para o endereço onde o painel Web está publicado.

Exemplos:

```env
EXPO_PUBLIC_WEB_API_URL=https://vistorias.suaempresa.com.br
```

ou, se estiver na Vercel:

```env
EXPO_PUBLIC_WEB_API_URL=https://nome-do-projeto.vercel.app
```

Não coloque barra no final. Use `https://site.com.br`, não `https://site.com.br/`.

## Se a Web não estiver na Vercel

Tudo bem. O app não sabe se a API está na Vercel, Render, Railway, VPS ou outro lugar.

O que importa é `EXPO_PUBLIC_WEB_API_URL` apontar para um servidor que responda os endpoints esperados:

```text
/api/ping
/api/session-profile
/api/mobile-inspections
/api/admin-inspections
/api/register-push-token
/api/submit-inspection
/api/update-profile-photo
```

Se a empresa trocar a hospedagem, mas mantiver esses endpoints funcionando, o app continua funcionando.

## Se a empresa trocar o Supabase por outro banco

O app usa Supabase diretamente para autenticação/sessão e também chama a Web/API para várias ações.

Para trocar o banco, existem dois caminhos.

### Caminho mais simples

Mantenha Supabase Auth no app e troque somente o banco usado pelo servidor.

Nesse caso:

- O login continua igual.
- O app continua pegando sessão Supabase.
- As APIs da Web passam a gravar em outro banco.
- O servidor precisa traduzir os dados para o mesmo formato que o app já espera.

### Caminho completo

Trocar também a autenticação.

Nesse caso será necessário alterar o app em `App.js`, principalmente:

- Login.
- Sessão salva.
- Renovação de token.
- Busca do perfil do usuário.
- Registro do push token.
- Headers enviados para a API.

Exemplos de substituição:

- Supabase Auth -> Firebase Auth, Auth0, Clerk ou login próprio.
- Supabase Database -> PostgreSQL, MySQL, SQL Server, MongoDB.
- Supabase Storage -> S3, Cloudflare R2, Azure Blob.

Regra prática: se trocar Supabase, faça o servidor assumir mais responsabilidade e deixe o app mobile chamar a API, em vez de acessar banco direto.

## Configuração do Firebase para push

Para notificações aparecerem com o app fechado no Android, precisa configurar Firebase Cloud Messaging no EAS.

Passo a passo:

1. Entre no Firebase Console.
2. Crie ou abra o projeto Firebase.
3. Adicione um app Android.
4. Use exatamente o pacote Android do app:

```text
com.vistorias.appinterno
```

5. Baixe o arquivo `google-services.json`.
6. Coloque o arquivo na raiz do projeto mobile somente na sua máquina.
7. Não envie esse arquivo para o Git.

O `app.config.js` já procura esse arquivo localmente ou pela variável `GOOGLE_SERVICES_JSON`.

## Subir `google-services.json` no EAS

Para builds na nuvem, suba o arquivo como variável secreta do tipo arquivo.

Preview:

```bash
eas env:create preview --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
```

Produção:

```bash
eas env:create production --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
```

## Configurar FCM V1 no EAS

O `google-services.json` inicializa o Firebase no app, mas o Expo também precisa da credencial FCM V1 para enviar push.

No Firebase:

1. Abra Configurações do projeto.
2. Vá em Contas de serviço.
3. Gere uma nova chave privada.
4. Baixe o JSON da service account.
5. Não envie esse arquivo para o Git.

Depois, configure no Expo/EAS:

```bash
eas credentials -p android
```

No menu:

1. Escolha o projeto.
2. Entre nas credenciais Android.
3. Configure `FCM V1 service account key`.
4. Envie o JSON da service account.

Sem isso, o app pode até registrar token, mas notificações com o app fechado não chegam.

## Instalar dependências

```bash
npm install
```

## Rodar localmente

Para abrir o Expo:

```bash
npm start
```

Para rodar no Android:

```bash
npm run android
```

Para testar no navegador, apenas para conferência visual:

```bash
npm run web
```

Observação: push notification real deve ser testado em build Android, não no navegador.

## Gerar APK de teste

```bash
npm run build:apk
```

Isso usa o perfil `preview` do `eas.json`.

## Gerar AAB para Play Store

```bash
npm run build:aab
```

Isso usa o perfil `production` do `eas.json`.

## Publicar atualização OTA

Quando a mudança é somente JavaScript/visual e não muda dependências nativas:

Preview:

```bash
eas update --channel preview --message "Descrição da mudança"
```

Produção:

```bash
eas update --channel production --message "Descrição da mudança"
```

Quando muda plugin nativo, Firebase, permissões, pacote Android ou dependência nativa, gere um novo build.

## Checklist antes de entregar para produção

1. `.env` configurado.
2. Painel Web publicado e funcionando.
3. `EXPO_PUBLIC_WEB_API_URL` apontando para o painel correto.
4. `google-services.json` configurado localmente ou no EAS.
5. FCM V1 configurado nas credenciais EAS.
6. Build Android gerado depois da configuração Firebase.
7. Login testado em celular real.
8. Envio de vistoria testado.
9. Foto obrigatória testada.
10. Notificação com app fechado testada.

## Problemas comuns

### O app abre, mas não carrega dados

Confira:

- `EXPO_PUBLIC_SUPABASE_URL`.
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ou `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
- `EXPO_PUBLIC_WEB_API_URL`.
- Se o painel Web/API está no ar.

### Notificação só aparece quando abre o app

Isso quase sempre significa que o push remoto não está configurado corretamente.

Confira:

- Permissão de notificação no celular.
- `google-services.json` no build Android.
- FCM V1 service account key configurada no EAS.
- Se o usuário logado registrou o token no painel/API.

### Alterei algo e o app não atualizou

Se foi mudança JS/visual, publique OTA com `eas update`.

Se foi mudança nativa, gere novo APK/AAB.

### Erro de Firebase no app

Confira se o pacote Android do Firebase é igual ao do app:

```text
com.vistorias.appinterno
```

Se mudar o pacote no futuro, precisa criar outro app Android no Firebase.
