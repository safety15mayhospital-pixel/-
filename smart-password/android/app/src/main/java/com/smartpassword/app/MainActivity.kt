package com.smartpassword.app

import android.os.Bundle
import androidx.fragment.app.FragmentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import com.smartpassword.app.ui.SmartPasswordApp

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(
                colorScheme = lightColorScheme(
                    primary = Color(0xFF2457C5),
                    secondary = Color(0xFF52627A),
                    background = Color(0xFFF7F8FC),
                    surface = Color.White
                )
            ) {
                SmartPasswordApp()
            }
        }
    }
}
