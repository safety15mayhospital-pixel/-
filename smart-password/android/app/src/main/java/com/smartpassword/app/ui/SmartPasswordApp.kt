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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import java.security.SecureRandom

private data class VaultItem(val title: String, val username: String, val password: String)

@Composable
fun SmartPasswordApp() {
    var isVaultOpen by remember { mutableStateOf(false) }
    var masterPassword by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val items = remember { mutableStateListOf<VaultItem>() }

    if (!isVaultOpen) {
        Column(
            modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text("SMART PASSWORD", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(18.dp))
            Text("خزنتك الرقمية", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("مكان واحد لحفظ كلمات مرورك المهمة", color = MaterialTheme.colorScheme.secondary)
            Spacer(Modifier.height(28.dp))
            OutlinedTextField(
                value = masterPassword,
                onValueChange = { masterPassword = it; error = null },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("كلمة المرور الرئيسية") },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                singleLine = true
            )
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
            Spacer(Modifier.height(16.dp))
            Button(onClick = {
                if (masterPassword.codePointCount(0, masterPassword.length) < 12) {
                    error = "استخدم 12 حرفًا على الأقل."
                } else {
                    // UI prototype only: no key derivation or vault unlock is performed here.
                    isVaultOpen = true
                    masterPassword = ""
                }
            }, modifier = Modifier.fillMaxWidth()) { Text("دخول للمعاينة") }
            Spacer(Modifier.height(16.dp))
            Text("نسخة تجريبية — التشفير والحفظ الآمن لم يتم ربطهما بعد.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
        }
    } else {
        Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.weight(1f)) {
                    Text("Smart Password", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Text("كلمات مرورك في مكان واحد", color = MaterialTheme.colorScheme.secondary)
                }
                TextButton(onClick = { isVaultOpen = false; items.clear() }) { Text("قفل") }
            }
            Spacer(Modifier.height(20.dp))
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primary), shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.padding(18.dp)) {
                    Text("خزنتك", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .8f), style = MaterialTheme.typography.labelMedium)
                    Text(items.size.toString(), color = androidx.compose.ui.graphics.Color.White, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                    Text("عناصر تجريبية خلال هذه الجلسة", color = androidx.compose.ui.graphics.Color.White.copy(alpha = .85f))
                }
            }
            Spacer(Modifier.height(20.dp))
            Text("إضافة كلمة مرور تجريبية", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(title, { title = it }, modifier = Modifier.fillMaxWidth(), label = { Text("الموقع أو التطبيق") }, singleLine = true)
            OutlinedTextField(username, { username = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("اسم المستخدم أو البريد الإلكتروني") }, singleLine = true)
            OutlinedTextField(password, { password = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("كلمة المرور") }, visualTransformation = PasswordVisualTransformation(), singleLine = true)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { password = generatePassword() }, modifier = Modifier.weight(1f)) { Text("توليد") }
                Button(onClick = {
                    if (title.isNotBlank() && password.isNotBlank()) {
                        items.add(VaultItem(title.trim(), username.trim(), password))
                        title = ""; username = ""; password = ""
                    }
                }, modifier = Modifier.weight(1f)) { Text("إضافة عنصر") }
            }
            Spacer(Modifier.height(20.dp))
            Divider()
            Text("العناصر المحفوظة", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(vertical = 12.dp))
            if (items.isEmpty()) {
                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text("الخزنة فارغة", color = MaterialTheme.colorScheme.secondary)
                }
            } else {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(items) { item ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(14.dp)) {
                                Text(item.title, fontWeight = FontWeight.SemiBold)
                                Text(item.username, color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.bodySmall)
                                Text("••••••••••", style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
            }
            Text("للمعاينة فقط: البيانات تبقى مؤقتًا في الذاكرة ولا يتم تشفيرها أو حفظها.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
    }
}

private fun generatePassword(length: Int = 20): String {
    val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+"
    val random = SecureRandom()
    return buildString(length) { repeat(length) { append(alphabet[random.nextInt(alphabet.length)]) } }
}
