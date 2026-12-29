package com.stoltzfus.focustasks;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FocusRemindersPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
