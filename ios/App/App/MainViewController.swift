import UIKit
import Capacitor

@objc(MainViewController)
class MainViewController: CAPBridgeViewController {
    private static let lightBg = UIColor(red: 0.961, green: 0.965, blue: 0.973, alpha: 1.0) // #F5F6F8
    private static let darkBg = UIColor(red: 0.031, green: 0.047, blue: 0.094, alpha: 1.0)  // #080C18
    private var lastPushedInsets: UIEdgeInsets = .zero

    override open func viewDidLoad() {
        super.viewDidLoad()
        applyBackground(MainViewController.lightBg)
        configureScrollViewLock()
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        configureScrollViewLock()
        pushSafeAreaInsetsToWebView(force: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            self?.configureScrollViewLock()
            self?.pushSafeAreaInsetsToWebView(force: true)
        }
    }

    override open func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        configureScrollViewLock()
        pushSafeAreaInsetsToWebView(force: false)
    }

    override open func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        configureScrollViewLock()
        pushSafeAreaInsetsToWebView(force: true)
    }

    private func configureScrollViewLock() {
        guard let webView = self.webView else { return }
        webView.isOpaque = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        if webView.scrollView.contentOffset != .zero {
            webView.scrollView.setContentOffset(.zero, animated: false)
        }
    }

    private func pushSafeAreaInsetsToWebView(force: Bool) {
        guard let webView = self.webView else { return }
        let insets = view.safeAreaInsets
        if !force && !webView.isLoading && insets == lastPushedInsets { return }
        if !webView.isLoading {
            lastPushedInsets = insets
        }
        let js = """
        (function(){
          var r = document.documentElement;
          if (!r) return;
          r.style.setProperty('--native-safe-top', '\(Int(ceil(insets.top)))px');
          r.style.setProperty('--native-safe-bottom', '\(Int(ceil(insets.bottom)))px');
          r.style.setProperty('--native-safe-left', '\(Int(ceil(insets.left)))px');
          r.style.setProperty('--native-safe-right', '\(Int(ceil(insets.right)))px');
        })();
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func applyBackground(_ color: UIColor) {
        view.backgroundColor = color
        view.window?.backgroundColor = color
        if let webView = self.webView {
            webView.backgroundColor = color
            webView.scrollView.backgroundColor = color
        }
    }

    @objc public func applyThemeMode(_ mode: String) {
        DispatchQueue.main.async {
            if mode == "dark" {
                self.overrideUserInterfaceStyle = .dark
                self.applyBackground(MainViewController.darkBg)
            } else {
                self.overrideUserInterfaceStyle = .light
                self.applyBackground(MainViewController.lightBg)
            }
        }
    }
}
