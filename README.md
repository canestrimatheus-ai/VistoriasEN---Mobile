<div align="center">

# 📱 Vistorias EN — Mobile (App de Campo)

**Aplicativo Mobile Offline-First para Vistorias e Inspeções Técnicas Veiculares em Pátio e Estrada**

[![React Native](https://img.shields.io/badge/React%20Native-0.81-61DAFB?style=flat-square&logo=react&logoColor=black)](https://reactnative.dev/)
[![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?style=flat-square&logo=expo&logoColor=white)](https://expo.dev/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth%20%26%20Sync-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![EAS Build](https://img.shields.io/badge/EAS-Build%20%26%20OTA-4630EB?style=flat-square&logo=expo&logoColor=white)](https://expo.dev/eas)
[![License](https://img.shields.io/badge/License-Proprietary-red?style=flat-square)](#)

</div>

---

## 📌 Visão Geral do Aplicativo

O **Vistorias EN Mobile** é o aplicativo de campo utilizado pelos vistoriadores e instrutores técnicos para realizar inspeções preventivas, auditorias de segurança e check-in de frotas pesadas e leves. Desenvolvido com foco em alta confiabilidade operacional, ele opera perfeitamente em locais remotos e pátios logísticos sem sinal de internet estável.

### 🛡️ Pilares Operacionais:
1. **Auditoria Anti-Fraude com Câmera Nativa**: A galeria de fotos do celular foi deliberadamente desabilitada. Todas as evidências fotográficas devem ser capturadas em tempo real na frente do veículo inspecionado.
2. **Coleta de Assinatura Digital Vetorial**: Painel touch para coleta das assinaturas de consentimento e fé pública do vistoriador e motorista, renderizadas em curvas vetoriais no laudo final.
3. **Resiliência Offline (Offline-First)**: Rascunhos e vistorias concluídas são gravados no armazenamento local (`AsyncStorage`) com sincronização automática com a nuvem assim que uma conexão de rede for restabelecida.
4. **Modelos de Checklist Vivos**: Ao abrir o app conectado à internet, ele sincroniza os modelos de vistoria vigentes disponibilizados pelo painel Web, suportando alterações de perguntas e exigências sem necessidade de atualizar o binário do app na Play Store.
5. **Notificações Push com FCM V1**: Alertas imediatos para o vistoriador quando uma vistoria for homologada ou exigir complementação.

---

## 🏗️ Fluxo Operacional & Arquitetura

```mermaid
flowchart TD
    subgraph App_Mobile ["📱 Dispositivo do Vistoriador"]
        Auth["Login / Supabase Auth"]
        ModelSync["Sincronização de Checklists Dinâmicos"]
        Wizard["Wizard de Vistoria (Passo a Passo)"]
        Cam["Câmera Obrigatória (Sem Galeria)"]
        Sig["Captura Vetorial de Assinatura"]
        LocalCache[("AsyncStorage Local: Rascunhos & Fila")]
    end

    subgraph Sync_Engine ["🔄 Motor de Sincronização"]
        NetCheck{"Conectividade Detectada?"}
        Payload["Empacotamento do Laudo + Fotos"]
    end

    subgraph Backend_Cloud ["☁️ API Central & Supabase"]
        API_Web["Vistorias EN Web (/api/submit-inspection)"]
        Storage[("Bucket Seguro: inspection-photos")]
        Database[("PostgreSQL: Registros de Auditoria")]
    end

    Auth --> ModelSync
    ModelSync --> Wizard
    Wizard --> Cam
    Wizard --> Sig
    Wizard --> LocalCache
    LocalCache --> NetCheck
    NetCheck -- Não --> LocalCache
    NetCheck -- Sim --> Payload
    Payload --> API_Web
    API_Web --> Storage
    API_Web --> Database
```

---

## ✨ Funcionalidades Principais

- **Checklist Guiado por Categorias**: Inspeção de cavalo mecânico, carreta, baú, equipamentos de bordo, luzes, pneus e itens de emergência.
- **Marcação Dinâmica de Conformidade**:
  - `Conforme`: Item aprovado nos padrões de qualidade.
  - `Não Conforme`: Exige preenchimento de justificativa textual e foto comprobatória obrigatória.
  - `Não se Aplica`: Ignorado no cômputo da auditoria.
- **Controle de Rascunhos & Retomada**: O vistoriador pode interromper uma inspeção para atender a outra emergência e retomá-la exatamente de onde parou.
- **Histórico & Status de Homologação**: Acompanhamento no próprio app se a vistoria enviada está `Aguardando aprovação`, `Concluída / Aprovada` ou `Reprovada`.
- **Perfil do Colaborador**: Exibição da foto do vistoriador, unidade operacional vinculada e status de sincronização de rede.

---

## 📁 Estrutura de Arquivos

```text
vistorias-mobile/
├── App.js                   # Aplicação completa (Auth, Wizard, Câmera, Assinatura e Sincronização)
├── app.json                 # Configurações do Expo (Package Android: com.vistorias.appinterno)
├── app.config.js            # Configuração dinâmica para injeção de google-services.json
├── eas.json                 # Perfis de build automatizados (Preview APK / Production AAB)
├── assets/                  # Ícones adaptativos, splash screens e assets visuais
│   ├── adaptive-icon.png
│   ├── icon.png
│   └── splash-icon.png
├── docs/                    # Documentação técnica e guias de homologação
│   └── IMPLEMENTACAO.md     # Instruções passo a passo de build EAS e FCM
├── package.json             # Dependências (React Native 0.81, Expo 54, Supabase JS)
└── README.md                # Guia técnico do projeto
```

---

## 🚀 Como Rodar e Desenvolver

### Pré-requisitos
- **Node.js** 20+ e **npm** 10+
- **Expo CLI** e **EAS CLI** instalados globalmente (`npm install -g eas-cli`)
- Dispositivo Android físico ou emulador com Android Studio
- O painel [Vistorias EN - Web](https://github.com/canestrimatheus-ai/Vistorias-EN---Web) já implantado

### 1. Clonagem e Instalação
```bash
git clone https://github.com/canestrimatheus-ai/VistoriasEN---Mobile.git
cd VistoriasEN---Mobile
npm install
```

### 2. Variáveis de Ambiente
Crie um arquivo `.env` na raiz do projeto:

```env
# URL da sua instância Supabase
EXPO_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co

# Chave anônima pública do Supabase
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_SUA_CHAVE_AQUI

# URL base da API Web (sem barra no final)
EXPO_PUBLIC_WEB_API_URL=https://vistorias.suaempresa.com.br
```

> ⚠️ **Aviso de Segurança**: Nunca inclua chaves de serviço (`service_role`) no mobile. O aplicativo deve conter estritamente permissões anônimas/públicas.

### 3. Executando Localmente
```bash
# Iniciar o Metro Bundler
npm start

# Executar direto no emulador Android
npm run android

# Executar no navegador para inspeção de layout
npm run web
```

---

## 📦 Como Gerar Build (APK e AAB)

O projeto está totalmente configurado para build na nuvem via **EAS Build**:

### 1. Autenticação no EAS
```bash
eas login
```

### 2. Geração do APK de Teste (Instalação Direta)
Gera o pacote `.apk` para instalação manual em aparelhos de homologação de campo:
```bash
npm run build:apk
```

### 3. Geração do Pacote de Produção (AAB para Google Play)
```bash
npm run build:aab
```

### 4. Atualizações Instantâneas (OTA - Over-The-Air)
Permite enviar correções de bugs, ajustes de layout ou novas regras de validação para todos os aparelhos sem precisar gerar novo APK:
```bash
# Canal de testes
eas update --channel preview --message "Ajuste na validação de fotos de pneus"

# Canal de produção
eas update --channel production --message "Melhoria de estabilidade no upload offline"
```

---

## 🔔 Configuração de Notificações Push (Firebase FCM V1)

Para que as notificações push funcionem mesmo com o aplicativo fechado no Android:
1. Adicione o arquivo `google-services.json` gerado no console do Firebase na raiz do projeto.
2. Configure a variável de arquivo secreto no EAS Build:
   ```bash
   eas env:create preview --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
   eas env:create production --name GOOGLE_SERVICES_JSON --type file --visibility secret --value ./google-services.json
   ```
3. Vincule a conta de serviço FCM V1 do Google Cloud nas credenciais do EAS:
   ```bash
   eas credentials -p android
   ```

---

## 📄 Licença
Propriedade privada e confidencial. Todos os direitos reservados.
