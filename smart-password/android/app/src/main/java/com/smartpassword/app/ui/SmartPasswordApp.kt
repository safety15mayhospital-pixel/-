package com.smartpassword.app.ui

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Divider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.smartpassword.app.security.BiometricVaultKey
import com.smartpassword.app.security.EncryptedVault
import com.smartpassword.app.security.VaultEntry
import java.security.SecureRandom
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SmartPasswordApp() {
    val context = LocalContext.current
    val vault = remember { EncryptedVault(context) }
    val biometricVault = remember { BiometricVaultKey(context) }
    val hostActivity = context as? FragmentActivity
    val scope = rememberCoroutineScope()
    var isVaultOpen by remember { mutableStateOf(false) }
    var isFirstRun by remember { mutableStateOf(!vault.isInitialized()) }
    var masterPassword by remember { mutableStateOf("") }
    var recoveryInput by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var recoveryDialog by remember { mutableStateOf<String?>(null) }
    var changeDialog by remember { mutableStateOf(false) }
    var newMasterPassword by remember { mutableStateOf("") }
    var confirmMasterPassword by remember { mutableStateOf("") }
    val entries = remember { mutableStateListOf<VaultEntry>() }

    if (!isVaultOpen) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                "SMART PASSWORD",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(18.dp))
            Text("خزنتك الرقمية", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text(
                if (isFirstRun) "أنشئ كلمة مرور رئيسية لحماية خزنتك"
                else "أدخل كلمة المرور الرئيسية لفتح خزنتك",
                color = MaterialTheme.colorScheme.secondary
            )
            Spacer(Modifier.height(28.dp))
            OutlinedTextField(
                value = masterPassword,
                onValueChange = { masterPassword = it; error = null },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("كلمة المرور الرئيسية") },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                singleLine = true,
                enabled = !busy
            )
            error?.let {
                Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp))
            }
            Spacer(Modifier.height(16.dp))
            Button(
                enabled = !busy && masterPassword.length >= 12,
                onClick = {
                    busy = true
                    val suppliedPassword = masterPassword.toCharArray()
                    masterPassword = ""
                    scope.launch {
                        try {
                            val loaded = withContext(Dispatchers.IO) {
                                vault.unlockOrCreate(suppliedPassword)
                            }
                            entries.clear()
                            entries.addAll(loaded)
                            isFirstRun = false
                            isVaultOpen = true
                            error = null
                        } catch (e: Exception) {
                            error = if (isFirstRun) "تعذر إنشاء الخزنة. حاول مرة أخرى."
                            else "كلمة المرور غير صحيحة أو ملف الخزنة تالف."
                        } finally {
                            suppliedPassword.fill('\u0000')
                            busy = false
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (busy) "جارٍ تجهيز الخزنة..." else if (isFirstRun) "إنشاء خزنة مشفّرة" else "فتح الخزنة")
            }


            if (biometricVault.isEnabled()) {
                Spacer(Modifier.height(10.dp))
                OutlinedButton(
                    enabled = !busy,
                    onClick = {
                        val activity = hostActivity
                        if (activity == null) {
                            error = "تعذر تشغيل نافذة البصمة على هذا الجهاز."
                        } else {
                            busy = true
                            scope.launch {
                                var pending: com.smartpassword.app.security.PendingBiometricUnlock? = null
                                try {
                                    val capability = BiometricManager.from(context)
                                        .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                                    check(capability == BiometricManager.BIOMETRIC_SUCCESS) {
                                        "البصمة القوية غير متاحة. استخدم كلمة المرور الرئيسية."
                                    }
                                    pending = withContext(Dispatchers.IO) {
                                        biometricVault.prepareDecryption()
                                    }
                                    val prepared = pending ?: error("Biometric unlock data is unavailable.")
                                    val prompt = BiometricPrompt(
                                        activity,
                                        ContextCompat.getMainExecutor(activity),
                                        object : BiometricPrompt.AuthenticationCallback() {
                                            override fun onAuthenticationSucceeded(
                                                result: BiometricPrompt.AuthenticationResult
                                            ) {
                                                val authenticatedCipher = result.cryptoObject?.cipher
                                                if (authenticatedCipher == null) {
                                                    prepared.wrappedKey.fill(0)
                                                    error = "تعذر إكمال فتح الخزنة بالبصمة."
                                                    busy = false
                                                    return
                                                }
                                                scope.launch {
                                                    var restoredKey: ByteArray? = null
                                                    try {
                                                        restoredKey = withContext(Dispatchers.IO) {
                                                            biometricVault.unwrapKey(authenticatedCipher, prepared.wrappedKey)
                                                        }
                                                        val loaded = withContext(Dispatchers.IO) {
                                                            vault.unlockWithBiometricKey(restoredKey!!)
                                                        }
                                                        entries.clear()
                                                        entries.addAll(loaded)
                                                        isFirstRun = false
                                                        isVaultOpen = true
                                                        error = null
                                                    } catch (e: Exception) {
                                                        error = "تعذر فتح الخزنة بالبصمة. استخدم كلمة المرور الرئيسية."
                                                    } finally {
                                                        restoredKey?.fill(0)
                                                        prepared.wrappedKey.fill(0)
                                                        busy = false
                                                    }
                                                }
                                            }

                                            override fun onAuthenticationError(
                                                errorCode: Int,
                                                errString: CharSequence
                                            ) {
                                                prepared.wrappedKey.fill(0)
                                                error = "لم يتم فتح الخزنة: $errString"
                                                busy = false
                                            }
                                        }
                                    )
                                    prompt.authenticate(
                                        biometricPromptInfo("فتح خزنة Smart Password"),
                                        BiometricPrompt.CryptoObject(prepared.cipher)
                                    )
                                } catch (e: Exception) {
                                    pending?.wrappedKey?.fill(0)
                                    error = e.message ?: "البصمة غير متاحة. استخدم كلمة المرور الرئيسية."
                                    busy = false
                                }
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("فتح الخزنة بالبصمة")
                }
            }

            if (vault.hasRecoveryKey()) {
                Spacer(Modifier.height(18.dp))
                Divider()
                Spacer(Modifier.height(12.dp))
                Text("نسيت كلمة المرور؟ يمكنك استخدام مفتاح الاسترداد.")
                OutlinedTextField(
                    value = recoveryInput,
                    onValueChange = { recoveryInput = it; error = null },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("مفتاح الاسترداد") },
                    singleLine = true,
                    enabled = !busy
                )
                OutlinedButton(
                    enabled = !busy && recoveryInput.isNotBlank(),
                    onClick = {
                        busy = true
                        val suppliedRecovery = recoveryInput.trim().toCharArray()
                        recoveryInput = ""
                        scope.launch {
                            try {
                                val loaded = withContext(Dispatchers.IO) {
                                    vault.unlockWithRecoveryKey(suppliedRecovery)
                                }
                                entries.clear()
                                entries.addAll(loaded)
                                isFirstRun = false
                                isVaultOpen = true
                                error = null
                            } catch (e: Exception) {
                                error = "مفتاح الاسترداد غير صحيح أو بيانات الخزنة تالفة."
                            } finally {
                                suppliedRecovery.fill('\u0000')
                                busy = false
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(if (busy) "جارٍ الاسترداد..." else "استرداد الخزنة")
                }
            }

            Spacer(Modifier.height(16.dp))
            Text(
                "تشفير محلي: Argon2id + AES-256-GCM. لا ترفع كلمة المرور الرئيسية إلى أي خادم.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.secondary
            )
        }
    } else {
        Column(
            Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .padding(20.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.weight(1f)) {
                    Text("Smart Password", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("خزنة محلية مشفّرة", color = MaterialTheme.colorScheme.secondary)
                }
                TextButton(onClick = {
                    vault.lock()
                    entries.clear()
                    title = ""
                    url = ""
                    username = ""
                    password = ""
                    isVaultOpen = false
                }) {
                    Text("قفل")
                }
            }

            Spacer(Modifier.height(14.dp))
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primary),
                shape = RoundedCornerShape(20.dp)
            ) {
                Column(Modifier.padding(18.dp)) {
                    Text("خزنتك", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .8f))
                    Text(
                        entries.size.toString(),
                        color = androidx.compose.ui.graphics.Color.White,
                        style = MaterialTheme.typography.headlineLarge,
                        fontWeight = FontWeight.Bold
                    )
                    Text("عناصر محفوظة بتشفير محلي", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .85f))
                }
            }

            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    enabled = !busy,
                    onClick = {
                        if (biometricVault.isEnabled()) {
                            scope.launch {
                                try {
                                    withContext(Dispatchers.IO) { biometricVault.disable() }
                                    error = "تم إلغاء فتح الخزنة بالبصمة."
                                } catch (e: Exception) {
                                    error = "تعذر إلغاء إعداد البصمة."
                                }
                            }
                        } else {
                            val activity = hostActivity
                            if (activity == null) {
                                error = "تعذر تشغيل نافذة البصمة على هذا الجهاز."
                            } else {
                                busy = true
                                scope.launch {
                                    var keyToWrap: ByteArray? = null
                                    try {
                                        val capability = BiometricManager.from(context)
                                            .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                                        check(capability == BiometricManager.BIOMETRIC_SUCCESS) {
                                            "فعّل بصمة قوية في إعدادات الهاتف أولًا."
                                        }
                                        keyToWrap = withContext(Dispatchers.IO) { vault.copySessionKey() }
                                        val cipher = withContext(Dispatchers.IO) {
                                            biometricVault.prepareEncryptionCipher()
                                        }
                                        val capturedKey = keyToWrap
                                        val prompt = BiometricPrompt(
                                            activity,
                                            ContextCompat.getMainExecutor(activity),
                                            object : BiometricPrompt.AuthenticationCallback() {
                                                override fun onAuthenticationSucceeded(
                                                    result: BiometricPrompt.AuthenticationResult
                                                ) {
                                                    val authenticatedCipher = result.cryptoObject?.cipher
                                                    if (authenticatedCipher == null) {
                                                        capturedKey?.fill(0)
                                                        error = "تعذر إكمال تفعيل البصمة."
                                                        busy = false
                                                        return
                                                    }
                                                    scope.launch {
                                                        try {
                                                            withContext(Dispatchers.IO) {
                                                                biometricVault.saveWrappedKey(authenticatedCipher, capturedKey!!)
                                                            }
                                                            error = "تم تفعيل فتح الخزنة بالبصمة."
                                                        } catch (e: Exception) {
                                                            error = "تعذر حفظ إعداد البصمة."
                                                        } finally {
                                                            capturedKey?.fill(0)
                                                            busy = false
                                                        }
                                                    }
                                                }

                                                override fun onAuthenticationError(
                                                    errorCode: Int,
                                                    errString: CharSequence
                                                ) {
                                                    capturedKey?.fill(0)
                                                    error = "لم يتم تفعيل البصمة: $errString"
                                                    busy = false
                                                }
                                            }
                                        )
                                        prompt.authenticate(
                                            biometricPromptInfo("تفعيل بصمة Smart Password"),
                                            BiometricPrompt.CryptoObject(cipher)
                                        )
                                    } catch (e: Exception) {
                                        keyToWrap?.fill(0)
                                        error = e.message ?: "تعذر تفعيل البصمة."
                                        busy = false
                                    }
                                }
                            }
                        }
                    },
                    modifier = Modifier.weight(1f)
                ) {
                    Text(if (biometricVault.isEnabled()) "إلغاء البصمة" else "تفعيل البصمة")
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = {
                        busy = true
                        scope.launch {
                            try {
                                val key = withContext(Dispatchers.IO) { vault.createRecoveryKey() }
                                recoveryDialog = key
                            } catch (e: Exception) {
                                error = "تعذر إنشاء مفتاح الاسترداد."
                            } finally {
                                busy = false
                            }
                        }
                    },
                    modifier = Modifier.weight(1f)
                ) {
                    Text(if (busy) "انتظر..." else "مفتاح الاسترداد")
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = { changeDialog = true },
                    modifier = Modifier.weight(1f)
                ) {
                    Text("تغيير كلمة المرور")
                }
            }

            Spacer(Modifier.height(18.dp))
            Text("إضافة كلمة مرور", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                title,
                { title = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("الموقع أو التطبيق") },
                singleLine = true
            )
            OutlinedTextField(
                url,
                { url = it },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                label = { Text("رابط الموقع (https://example.com)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri)
            )
            OutlinedTextField(
                username,
                { username = it },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                label = { Text("اسم المستخدم أو البريد الإلكتروني") },
                singleLine = true
            )
            OutlinedTextField(
                password,
                { password = it },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                label = { Text("كلمة المرور") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { password = generatePassword() },
                    modifier = Modifier.weight(1f)
                ) {
                    Text("توليد")
                }
                Button(
                    enabled = title.isNotBlank() && password.isNotBlank() && !busy,
                    onClick = {
                        busy = true
                        val normalizedUrl = url.trim()
                        val validUrl = normalizedUrl.isEmpty() || runCatching {
                            val parsed = java.net.URI(normalizedUrl)
                            parsed.scheme in listOf("https", "http") && !parsed.host.isNullOrBlank()
                        }.getOrDefault(false)
                        if (!validUrl) {
                            error = "رابط الموقع غير صالح. استخدم https:// أو http://"
                            busy = false
                            return@launch
                        }
                        val next = entries.toList() + VaultEntry(title.trim(), username.trim(), password, normalizedUrl)
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) { vault.save(next) }
                                entries.add(next.last())
                                title = ""
                                url = ""
                                username = ""
                                password = ""
                                error = null
                            } catch (e: Exception) {
                                error = "تعذر حفظ العنصر المشفّر."
                            } finally {
                                busy = false
                            }
                        }
                    },
                    modifier = Modifier.weight(1f)
                ) {
                    Text(if (busy) "حفظ..." else "حفظ مشفّر")
                }
            }

            error?.let {
                Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp))
            }
            Spacer(Modifier.height(16.dp))
            Divider()
            Text(
                "العناصر المحفوظة",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(vertical = 12.dp)
            )
            if (entries.isEmpty()) {
                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text("الخزنة فارغة", color = MaterialTheme.colorScheme.secondary)
                }
            } else {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.weight(1f)) {
                    items(entries) { entry ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(14.dp)) {
                                Text(entry.title, fontWeight = FontWeight.SemiBold)
                                if (entry.url.isNotBlank()) {
                                    Text(entry.url, style = MaterialTheme.typography.bodySmall)
                                }
                                Text(
                                    entry.username,
                                    color = MaterialTheme.colorScheme.secondary,
                                    style = MaterialTheme.typography.bodySmall
                                )
                                Text("••••••••••", style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
            Text(
                "تُحفظ الخزنة مشفّرة محليًا. أضف رابط الموقع لتفعيل مطابقة الحسابات مع إضافة المتصفح.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.secondary
            )
        }
    }

    recoveryDialog?.let { recoveryKey ->
        AlertDialog(
            onDismissRequest = { recoveryDialog = null },
            title = { Text("مفتاح استرداد الخزنة") },
            text = {
                Column {
                    Text("احفظ هذا المفتاح خارج الهاتف في مكان آمن. لن يمكن عرضه مرة أخرى بعد إغلاق النافذة.")
                    Spacer(Modifier.height(12.dp))
                    Text(recoveryKey, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(8.dp))
                    Text("تغيير كلمة المرور الرئيسية يلغي مفتاح الاسترداد الحالي؛ أنشئ مفتاحًا جديدًا بعد التغيير.")
                }
            },
            confirmButton = {
                TextButton(onClick = { recoveryDialog = null }) {
                    Text("حفظته")
                }
            }
        )
    }

    if (changeDialog) {
        AlertDialog(
            onDismissRequest = {
                changeDialog = false
                newMasterPassword = ""
                confirmMasterPassword = ""
            },
            title = { Text("تغيير كلمة المرور الرئيسية") },
            text = {
                Column {
                    OutlinedTextField(
                        value = newMasterPassword,
                        onValueChange = { newMasterPassword = it },
                        label = { Text("كلمة المرور الجديدة (12 حرفًا على الأقل)") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = confirmMasterPassword,
                        onValueChange = { confirmMasterPassword = it },
                        label = { Text("تأكيد كلمة المرور الجديدة") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !busy &&
                        newMasterPassword.length >= 12 &&
                        newMasterPassword == confirmMasterPassword,
                    onClick = {
                        busy = true
                        val supplied = newMasterPassword.toCharArray()
                        newMasterPassword = ""
                        confirmMasterPassword = ""
                        changeDialog = false
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) {
                                    vault.changeMasterPassword(supplied)
                                }
                                error = "تم تغيير كلمة المرور. أنشئ مفتاح استرداد جديدًا الآن."
                            } catch (e: Exception) {
                                error = "تعذر تغيير كلمة المرور. حاول مرة أخرى."
                            } finally {
                                supplied.fill('\u0000')
                                busy = false
                            }
                        }
                    }
                ) {
                    Text("تأكيد التغيير")
                }
            },
            dismissButton = {
                TextButton(onClick = {
                    changeDialog = false
                    newMasterPassword = ""
                    confirmMasterPassword = ""
                }) {
                    Text("إلغاء")
                }
            }
        )
    }
}

private fun generatePassword(length: Int = 20): String {
    val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+"
    val random = SecureRandom()
    return buildString(length) {
        repeat(length) { append(alphabet[random.nextInt(alphabet.length)]) }
    }
}


private fun biometricPromptInfo(title: String): BiometricPrompt.PromptInfo =
    BiometricPrompt.PromptInfo.Builder()
        .setTitle(title)
        .setSubtitle("استخدم البصمة للتحقق من هويتك")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        .setNegativeButtonText("إلغاء")
        .build()
