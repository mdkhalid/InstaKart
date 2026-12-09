"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Trash2, ShoppingBag, Lock, ArrowRight, UserPlus } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/utils";
import { getStoreConfig } from "@/lib/api";
import { useCart } from "@/hooks/useCart";
import { useAuthStore } from "@/stores/authStore";
import { LoginModal } from "@/components/auth/LoginModal";

export default function CartPage() {
  const router = useRouter();
  const { items, total, itemCount, updateQty, removeItem, clearCart } = useCart();
  const user = useAuthStore((state) => state.user);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [config, setConfig] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    getStoreConfig()
      .then((c) => { if (!cancelled) setConfig(c); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const FREE_DELIVERY_THRESHOLD = config?.freeDeliveryThreshold ?? (Number(process.env.NEXT_PUBLIC_FREE_DELIVERY_THRESHOLD) || 499);
  const DELIVERY_FEE = config?.deliveryFee ?? (Number(process.env.NEXT_PUBLIC_DELIVERY_FEE) ?? 40);

  return (
    <>
      <Navbar />
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Shopping Cart</h1>

        {items.length === 0 ? (
          <div className="text-center py-12">
            <ShoppingBag className="h-16 w-16 mx-auto text-gray-300 mb-4" />
            <p className="text-gray-500 text-lg mb-4">Your cart is empty</p>
            <Link href="/">
              <Button>Start Shopping</Button>
            </Link>
          </div>
        ) : (
          <>
            {/* Login CTA Banner — shown only for anonymous users */}
            {!user && (
              <div className="bg-gradient-to-r from-primary-50 to-primary-100/50 border border-primary-200 rounded-xl p-4 mb-6">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 bg-primary-600 rounded-full flex items-center justify-center flex-shrink-0">
                      <Lock className="h-4 w-4 text-white" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-gray-900">
                        Login to save your cart & checkout
                      </p>
                      <p className="text-xs text-gray-600 mt-0.5">
                        Your cart is stored locally — login to persist it across devices
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:ml-auto">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowLoginModal(true)}
                      className="border-primary-300 text-primary-700 hover:bg-primary-50"
                    >
                      <Lock className="h-3.5 w-3.5 mr-1.5" />
                      Login
                    </Button>
                    <Link href="/register">
                      <Button size="sm" className="bg-primary-600 hover:bg-primary-700">
                        <UserPlus className="h-3.5 w-3.5 mr-1.5" />
                        Sign Up
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-3">
                {items.map((item) => (
                  <div key={item.productId} className="flex items-center bg-white border rounded-xl p-4">
                    <div className="flex-1">
                      <h3 className="font-medium text-gray-900">{item.name}</h3>
                      <p className="text-primary-600 font-semibold mt-1">{formatPrice(item.price)}</p>
                    </div>
                    <div className="flex items-center space-x-3">
                      <div className="flex items-center border rounded-lg">
                        <button onClick={() => updateQty(item.productId, item.quantity - 1)} className="p-1.5 hover:bg-gray-50">
                          {item.quantity === 1 ? (
                            <Trash2 className="h-4 w-4 text-red-500" onClick={() => removeItem(item.productId)} />
                          ) : (
                            <span className="px-1">-</span>
                          )}
                        </button>
                        <span className="px-3 font-medium text-sm">{item.quantity}</span>
                        <button onClick={() => updateQty(item.productId, item.quantity + 1)} className="p-1.5 hover:bg-gray-50">
                          <span className="px-1">+</span>
                        </button>
                      </div>
                      <button onClick={() => removeItem(item.productId)} className="p-1.5 text-red-500 hover:bg-red-50 rounded">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
                <button onClick={clearCart} className="text-sm text-gray-500 hover:text-red-600">
                  Clear Cart
                </button>
              </div>

              <div className="bg-white border rounded-xl p-6 h-fit">
                <h2 className="text-lg font-semibold mb-4">Order Summary</h2>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Items ({itemCount})</span>
                    <span>{formatPrice(total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Delivery</span>
                    <span>{total >= FREE_DELIVERY_THRESHOLD ? "Free" : formatPrice(DELIVERY_FEE)}</span>
                  </div>
                  <div className="border-t pt-2 mt-2">
                    <div className="flex justify-between font-semibold text-base">
                      <span>Total</span>
                      <span>{formatPrice(total + (total >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_FEE))}</span>
                    </div>
                  </div>
                </div>
                <Button
                  className="w-full mt-4"
                  onClick={() => {
                    if (!user) {
                      setShowLoginModal(true);
                      return;
                    }
                    router.push("/checkout");
                  }}
                >
                  {user ? (
                    <>
                      Proceed to Checkout
                      <ArrowRight className="h-4 w-4 ml-1.5" />
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 mr-1.5" />
                      Login to Checkout
                    </>
                  )}
                </Button>
              </div>
            </div>
          </>
        )}
      </main>
      <Footer />
      <LoginModal
        open={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        context="Login to save your cart and proceed to checkout"
      />
    </>
  );
}
