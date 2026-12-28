package com.studymap.review.plus;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(StudyExport.class);
        super.onCreate(state);
    }
}
