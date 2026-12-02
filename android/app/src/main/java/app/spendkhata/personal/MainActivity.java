package app.spendkhata.personal;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static final String EXTRA_ROUTE = "route";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SpendKhataPlugin.class);
        SpendKhataPlugin.setLaunchRoute(getIntent());
        super.onCreate(savedInstanceState);
    }
}
