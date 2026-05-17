# Documentação de implementação do aplicativo mobile

Este documento é para a equipe de T.I. que vai instalar, configurar ou manter o aplicativo mobile em outro ambiente.

O app foi feito com **Expo/React Native**. No projeto original, ele conversa com uma Web/API publicada na **Vercel** e com autenticação/banco no **Supabase**.

Se a empresa for usar outro servidor, tudo bem. O ponto principal é: o app precisa saber qual é a URL da API e essa API precisa responder no mesmo formato esperado pelo aplicativo.

## Como o mobile se encaixa no sistema

Pense assim:

```text
Celular do motorista/vistoriador
        |
        v
App Mobile
        |
        v
API da Web
        |
        v
Banco de dados / Storage / Auth
```

O app não deve receber chave administrativa de banco. Ele usa chave pública para login/sessão e chama a API para operações sensíveis.

## O que o T.I. precisa ter antes de começar

Na máquina de quem vai gerar o app:

- Node.js 20 ou superior.
- npm 10 ou superior.
- Git.
- Conta Expo/EAS.
- Android Studio, se for usar emulador.
- Celular Android físico, para testar câmera e push.

No servidor:

- Painel Web/API já publicado.
- Banco configurado.
- HTTPS funcionando.
- Endpoints da API respondendo.

No Firebase/Expo:

- Projeto Firebase.
- App Android cadastrado.
- `google-services.json`.
- FCM V1 configurado no EAS.

## Variáveis do app

Crie um arquivo `.env` na raiz do projeto mobile.

Exemplo:

```env
EXPO_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_SUA_CHAVE_PUBLICA
EXPO_PUBLIC_WEB_API_URL=https://seu-servidor.com.br
```

Se o Supabase usar anon key:

```env
EXPO_PUBLIC_SUPABASE_ANON_KEY=SUA_ANON_KEY
```

Use `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ou `EXPO_PUBLIC_SUPABASE_ANON_KEY`. Não precisa das duas.

## O que cada variável faz

`EXPO_PUBLIC_SUPABASE_URL`

Endereço do Supabase usado para login e sessão.

`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Chave pública do Supabase. Pode ficar no app.

`EXPO_PUBLIC_SUPABASE_ANON_KEY`

Alternativa à publishable key.

`EXPO_PUBLIC_WEB_API_URL`

Endereço do servidor onde a API está publicada.

Exemplo:

```text
https://vistorias.suaempresa.com.br
```

Não coloque barra no final.

## Endpoints que a API precisa oferecer

Se a empresa hospedar fora da Vercel ou recriar a API em outro backend, mantenha estes endpoints:

```text
GET  /api/ping
POST /api/session-profile
GET  /api/mobile-inspections
POST /api/mobile-inspections
POST /api/admin-inspections
POST /api/register-push-token
POST /api/submit-inspection
POST /api/update-profile-photo
```

O app espera respostas JSON.

Se mudar o formato das respostas, precisa ajustar `App.js`.

## Banco de dados

O SQL base do sistema está no repositório Web, em:

```text
database/supabase-schema.sql
```

O mobile também mantém uma cópia histórica dos scripts em:

```text
supabase-schema.sql
inspection-schedules-schema.sql
```

Se a equipe for montar outro ambiente, use o SQL do repositório Web como fonte principal.

## Firebase e push com app fechado

Para notificação aparecer quando o app está fechado, não basta pedir permissão no celular.

Precisa ter:

- `google-services.json` correto no build Android.
- FCM V1 configurado no EAS.
- token Expo salvo no usuário.
- API enviando push para Expo.

### Passo a passo no Firebase

1. Abra o Firebase Console.
2. Crie ou abra o projeto.
3. Adicione um app Android.
4. Use o pacote:

```text
com.vistorias.appinterno
```

5. Baixe `google-services.json`.
6. Coloque esse arquivo na raiz do projeto mobile, apenas na máquina local.
7. Não envie para o Git.

### Passo a passo no EAS

Suba o `google-services.json` como variável secreta:

```bash
eas env:create preview --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
eas env:create production --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
```

Depois configure a chave FCM V1:

```bash
eas credentials -p android
```

No menu, configure a service account do Firebase para FCM V1.

Se isso não for feito, o app pode funcionar aberto, mas a notificação com app fechado não chega.

## Como instalar dependências

```bash
npm install
```

## Como rodar para teste

```bash
npm start
```

Depois escolha Android ou leia o QR Code.

Para rodar no Android:

```bash
npm run android
```

## Como gerar APK de teste

```bash
npm run build:apk
```

Esse comando usa o perfil `preview`.

## Como gerar AAB para loja

```bash
npm run build:aab
```

Esse comando usa o perfil `production`.

## Quando usar OTA

Use OTA quando mudar apenas JavaScript, textos, layout ou regras do app.

Preview:

```bash
eas update --channel preview --message "Mensagem da atualização"
```

Produção:

```bash
eas update --channel production --message "Mensagem da atualização"
```

Não use OTA quando mudar:

- `app.json`;
- permissões nativas;
- Firebase;
- plugins Expo;
- dependências nativas;
- pacote Android.

Nesses casos, gere novo build.

## Se a empresa usar outro banco

O ideal é o mobile nem saber qual banco está por trás.

O melhor desenho é:

```text
Mobile -> API -> Banco
```

Se trocar Supabase por PostgreSQL próprio, MySQL, SQL Server ou MongoDB, deixe essa troca no servidor. O app deve continuar chamando a API.

Se também trocar o Supabase Auth, aí precisa alterar o app:

- função de login;
- renovação de sessão;
- logout;
- token enviado para API;
- busca do perfil;
- registro de push token.

Essas partes ficam em `App.js`.

## Checklist para homologação

1. Instalar APK no celular.
2. Fazer login.
3. Ver nome/foto do usuário.
4. Ver botões de vistoria corretos.
5. Tirar foto pela câmera.
6. Enviar vistoria.
7. Conferir se apareceu no painel.
8. Aprovar no painel.
9. Reprovar no painel com motivo.
10. Fechar o app.
11. Enviar uma notificação de teste.
12. Confirmar que a notificação chegou com o app fechado.

Se isso passou, o app está pronto para teste com usuários reais.
