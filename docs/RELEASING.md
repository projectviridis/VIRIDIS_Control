# Vydání nové verze a podepisování

## Jak vydat verzi

1. Zvedni verzi v `package.json` (např. `0.2.0` → `0.3.0`) a commitni to na `main`.
2. Vytvoř a pushni tag se stejným číslem:

   ```bash
   git tag v0.3.0
   git push origin v0.3.0
   ```

3. GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) postupně:
   - spustí typecheck, testy a build,
   - ověří, že tag odpovídá verzi v `package.json` (jinak skončí chybou),
   - sestaví `VIRIDIS-Control-Setup-X.Y.Z.exe` a `VIRIDIS-Control-X.Y.Z-portable.exe`,
   - podepíše je, pokud jsou nastavené údaje k certifikátu (viz níže), a ověří platnost podpisu,
   - založí **Release** se soubory, kontrolními součty `SHA256SUMS.txt` a seznamem změn.

Každý push a pull request projde typecheckem, testy a buildem. Výsledky jsou na záložce **Actions**.

## Podepisování instalátoru

Nepodepsaný instalátor funguje, jen Windows SmartScreen při spuštění varuje *„Systém Windows ochránil váš počítač“*. Podpis ukáže, kdo aplikaci vydal, a varování časem zmizí, až instalátor získá u Microsoftu reputaci. Ani podepsaný soubor nemusí být bez varování hned od prvního dne.

Podpis potřebuje certifikát vydaný na ověřenou osobu nebo organizaci. Ten musí pořídit tým, protože vyžaduje ověření identity a obvykle platbu. CI ho pak použije automaticky. Od roku 2023 musí být soukromý klíč certifikátu pro podpis kódu v hardwarovém tokenu nebo v cloudu, takže nový certifikát už většinou nejde jednoduše vyexportovat do souboru `.pfx`.

### Možnost A: Azure Trusted Signing (doporučeno)

Cloudová služba Microsoftu, platí se měsíčně (tarif Basic). Klíč drží Microsoft, CI se přihlašuje aplikací v Entra ID. Kdo může službu používat (organizace / jednotlivci, země) se mění, takže ji ověř v dokumentaci Microsoftu.

1. V Azure založ *Trusted Signing Account*, projdi ověřením identity a vytvoř *Certificate Profile* (Public Trust).
2. V Entra ID zaregistruj aplikaci, vytvoř jí *client secret* a přiděl jí na účtu roli **Trusted Signing Certificate Profile Signer**.
3. V GitHubu (**Settings → Secrets and variables → Actions**) nastav:

   | Druh | Název | Hodnota |
   |---|---|---|
   | Secret | `AZURE_TENANT_ID` | ID tenanta (Directory ID) |
   | Secret | `AZURE_CLIENT_ID` | ID registrované aplikace |
   | Secret | `AZURE_CLIENT_SECRET` | tajný klíč aplikace |
   | Variable | `AZURE_SIGN_ENDPOINT` | endpoint účtu podle regionu, např. `https://weu.codesigning.azure.net` |
   | Variable | `AZURE_SIGN_ACCOUNT` | název Trusted Signing Account |
   | Variable | `AZURE_SIGN_PROFILE` | název Certificate Profile |

### Možnost B: SignPath Foundation (zdarma pro open source)

SignPath podepisuje open-source projekty zdarma, ale repozitář musí mít open-source licenci (zatím ji nemá) a projekt musí projít schválením. Napojení se dělá přes jejich GitHub Action a do tohoto workflow by se doplnil jeden krok.

### Možnost C: vlastní certifikát jako `.pfx`

Hodí se jen pro starší certifikát, který jde exportovat do `.pfx`.

| Druh | Název | Hodnota |
|---|---|---|
| Secret | `WIN_CSC_LINK` | obsah `.pfx` v base64 (`base64 -w0 cert.pfx`) |
| Secret | `WIN_CSC_KEY_PASSWORD` | heslo k `.pfx` |

**Self-signed certifikát nepomůže:** Windows mu nedůvěřuje a varování zůstane.

## Ruční sestavení (bez CI)

```bash
npm ci
npm run dist        # dist/VIRIDIS-Control-Setup-X.Y.Z.exe a dist/VIRIDIS-Control-X.Y.Z-portable.exe
```
