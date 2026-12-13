package com.smartpassword.app.ui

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
    val scope = rememberCoroutineScope()
    var isVaultOpen by remember { mutableStateOf(false) }
    var isFirstRun by remember { mutableStateOf(!vault.isInitialized()) }
    var masterPassword by remember { mutableStateOf("") }\n    var recoveryInput by remember { mutableStateOf("") }\n    var recoveryDialog by remember { mutableStateOf<String?>(null) }\n    var changeDialog by remember { mutableStateOf(false) }\n    var newMasterPassword by remember { mutableStateOf("") }\n    var confirmMasterPassword by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val entries = remember { mutableStateListOf<VaultEntry>() }

    if (!isVaultOpen) {
        Column(
            modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text("SMART PASSWORD", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(18.dp))
            Text("خزنتك الرقمية", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text(
                if (isFirstRun) "أنشئ كلمة مرور رئيسية لحماية خزنتك" else "أدخل كلمة المرور الرئيسية لفتح خزنتك",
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
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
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
                            error = if (isFirstRun) "تعذر إنشاء الخزنة. حاول مرة أخرى." else "كلمة المرور غير صحيحة أو ملف الخزنة تالف."
                        } finally {
                            suppliedPassword.fill('\u0000')
                            busy = false
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth()
            ) { Text(if (busy) "جارٍ تجهيز الخزنة..." else if (isFirstRun) "إنشاء خزنة مشفّرة" else "فتح الخزنة") }
            Spacer(Modifier.height(16.dp))
            Text(
                "تشفير محلي: Argon2id + AES-256-GCM. لا ترفع كلمة المرور الرئيسية إلى أي خادم.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.secondary
            )
        }
    } else {
        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.weight(1f)) {
                    Text("Smart Password", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("خزنة محلية مشفّرة", color = MaterialTheme.colorScheme.secondary)
                }
                TextButton(onClick = {
                    vault.lock()
                    entries.clear()
                    title = ""; username = ""; password = ""
                    isVaultOpen = false
                }) { Text("قفل") }
            }
            Spacer(Modifier.height(20.dp))
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primary), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.padding(18.dp)) {
                    Text("خزنتك", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .8f), style = MaterialTheme.typography.labelMedium)
                    Text(entries.size.toString(), color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                    Text("عناصر محفوظة بتشفير محلي", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .85f))
                }
            }
            Spacer(Modifier.height(20.dp))
            Text("إضافة كلمة مرور", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(title, { title = it }, modifier = Modifier.fillMaxWidth(), label = { Text("الموقع أو التطبيق") }, singleLine = true)
            OutlinedTextField(username, { username = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("اسم المستخدم أو البريد الإلكتروني") }, singleLine = true)
            OutlinedTextField(password, { password = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("كلمة المرور") }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { password = generatePassword() }, modifier = Modifier.weight(1f)) { Text("توليد") }
                Button(
                    enabled = title.isNotBlank() && password.isNotBlank() && !busy,
                    onClick = {
                        busy = true
                        val next = entries.toList() + VaultEntry(title.trim(), username.trim(), password)
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) { vault.save(next) }
                                entries.add(next.last())
                                title = ""; username = ""; password = ""
                                error = null
                            } catch (e: Exception) {
                                error = "تعذر حفظ العنصر المشفّر."
                            } finally {
                                busy = false
                            }
                        }
                    },
                    modifier = Modifier.weight(1f)
                ) { Text(if (busy) "حفظ..." else "حفظ مشفّر") }
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
            Spacer(Modifier.height(20.dp))
            Divider()
            Text("العناصر المحفوظة", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 12.dp))
            if (entries.isEmpty()) {
                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text("الخزنة فارغة", color = MaterialTheme.colorScheme.secondary)
                }
            } else {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(entries) { entry ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(14.dp)) {
                                Text(entry.title, fontWeight = FontWeight.SemiBold)
                                Text(entry.username, color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.bodySmall)
                                Text("••••••••••", style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
            Text("يتم حفظ الخزنة مشفّرة على هذا الجهاز فقط. لم تُضف المزامنة أو الاستعادة بعد.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
        }
    }
}

private fun generatePassword(length: Int = 20): String {
    val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+"
    val random = SecureRandom()
    return buildString(length) { repeat(length) { append(alphabet[random.nextInt(alphabet.length)]) } }
}
